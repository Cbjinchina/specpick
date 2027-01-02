"""Offline experiment for regular light-background shopping grids (image above text)."""
import argparse
import json
import re
import time
import unicodedata
from pathlib import Path

import cv2
import numpy as np
from rapidocr_onnxruntime.main import DEFAULT_CFG_PATH, TextRecognizer, read_yaml


def make_engine():
    # Pin rapidocr-onnxruntime==1.4.4. Grid projections replace detection and rotation.
    config = read_yaml(DEFAULT_CFG_PATH)['Rec']
    config.update(model_path=str(DEFAULT_CFG_PATH.parent/config['model_path']),
                  intra_op_num_threads=2, inter_op_num_threads=1,
                  rec_img_shape=[3,48,128])
    return TextRecognizer(config)


def runs(mask, minimum):
    edges = np.flatnonzero(np.diff(np.r_[False, mask, False].astype(int)))
    return [(int(a), int(b)) for a, b in edges.reshape(-1, 2) if b-a >= minimum]


def grid(image):
    ink = image.min(axis=2) < 200
    rows = runs(ink.mean(axis=1) > .15, 40)
    cols = runs(ink.mean(axis=0) > .15, 40)
    if not rows or not cols:
        raise ValueError('未找到规则商品网格')
    widths = np.array([b-a for a, b in cols])
    heights = np.array([b-a for a, b in rows])
    if (widths.max()/widths.min() > 1.2 or heights.max()/heights.min() > 1.2
            or not .68 < np.median(widths)/np.median(heights) < 1.65):
        raise ValueError('商品卡尺寸不一致，请裁剪后重试')
    if len(cols)*len(rows) > 60:
        raise ValueError('请分批处理')
    boxes = []
    for i, (top, bottom) in enumerate(rows):
        end = rows[i+1][0] if i+1 < len(rows) else len(image)
        for left, right in cols:
            if ink[top:bottom,left:right].mean() < .15:
                raise ValueError('存在空白或错位的商品卡')
            boxes.append((left, top, right, end, bottom))
    return boxes


def fields(lines):
    texts = [unicodedata.normalize('NFKC', l['text']).strip() for l in lines]
    units = r'(?:kg|mg|ml|g|l|克|千克|毫升|升|抽|卷|片|包|瓶|盒|支|个|袋|GB|TB)'
    specs = []
    for t in texts:
        specs.extend(re.findall(r'(?<![A-Za-z0-9])\d+(?:\.\d+)?\s*'+units+r'(?![a-z])(?:\s*[×xX*]\s*\d+\s*(?:瓶|盒|包|袋|支|卷|片)?)?', t, re.I))
    amounts = [re.fullmatch(r'¥\s*(\d+(?:\.\d{1,2})?)', t) for t in texts]
    hits = [m[1] for m in amounts if m]
    raw = ' '.join(texts)
    conditional = re.search(r'券|定金|订金|每期|月供|首付|尾款|起价|元起|会员|预售|预约|补贴|满减|低至|到手|¥[\d. ]+起',raw)
    versions = re.findall(r'(\d{1,2})GB?',raw,re.I)
    uncertain = any(l['confidence'] < .80 for l in lines)
    safe = (len(hits)==1 and raw.count('¥')==1 and not conditional and not uncertain
            and len(set(versions))<2 and float(hits[0])>0)
    return dict(specHints=specs, labelPrice=hits[0] if safe else None,
                review=not safe)


def batches(image, engine):
    boxes = grid(image)
    yield read_group(image, engine, boxes[:2])
    for start in range(2, len(boxes), 10):
        yield read_group(image, engine, boxes[start:start+10])


def read_group(image, engine, boxes):
    cards, crops, positions = [], [], []
    for left, top, right, end, bottom in boxes:
        card = dict(box=[left, top, right, end], lines=[])
        cards.append(card)
        band = image[bottom:end, left:right]
        ink = band.min(axis=2) < 200
        for a, b in runs(ink.mean(axis=1) > .012, 5):
            xs = np.flatnonzero(ink[a:b].any(axis=0))
            margin = max(2, (b-a)//6)
            line = band[max(0,a-margin):b+margin, max(0,xs[0]-margin):xs[-1]+margin+1]
            crops.append(cv2.copyMakeBorder(line, 1, 1, 3, 3, cv2.BORDER_CONSTANT,
                                           value=(255,255,255)))
            positions.append((card, bottom+a-top))
    if crops:
        results, _ = engine(crops, False)
        for (card, y), (text, score, *_) in zip(positions, results, strict=True):
            card['lines'].append(dict(y=y, text=text, confidence=round(float(score),4)))
    for card in cards:
        card.update(fields(card["lines"]))
    return cards


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image', type=Path)
    args = parser.parse_args()
    start = time.perf_counter()
    image = cv2.imread(str(args.image))
    if image is None:
        parser.error('无法读取图片')
    cv2.setNumThreads(1)
    engine = make_engine()
    for cards in batches(image, engine):
        print(json.dumps(dict(seconds=round(time.perf_counter()-start, 3), cards=cards),
                         ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
