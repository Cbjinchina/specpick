"""Run python grid_trial.py ../../web/example-jd.jpg > grid.jsonl then
python grid_check.py /path/to/NotoSansCJK-Regular.ttc grid.jsonl
Requires rapidocr-onnxruntime==1.4.4 and Pillow. Timings start after imports.
"""
import sys
import json
from PIL import Image, ImageDraw, ImageFont
import numpy as np
import cv2
from grid_trial import fields, batches, grid, make_engine

samples = [
    ('纯牛奶','250mL×12盒','￥39.90'),
    ('洗衣液','2kg','￥29.90'),
    ('柔软纸巾','120抽','￥12.80'),
    ('蓝牙耳机','黑色','￥199.00'),
    ('燕麦片','500g','￥19.90'),
    ('矿泉水','550mL','预约商品'),
]


def mixed(cols):
    im = Image.new('RGB',(cols*300,len(samples)//cols*430),'white')
    d = ImageDraw.Draw(im)
    font = ImageFont.truetype(sys.argv[1],30)
    for i, lines in enumerate(samples):
        x,y = (i%cols)*300+10,(i//cols)*430+10
        d.rectangle((x,y,x+279,y+269),fill='#789aba')
        for j,t in enumerate(lines):
            d.text((x+10,y+270+44*j),t,font=font,fill='black' if j<2 else '#a00')
    return cv2.cvtColor(np.asarray(im),cv2.COLOR_RGB2BGR)


if __name__ == '__main__':
    cv2.setNumThreads(1)
    engine = make_engine()
    for cols in (2,3):
        cards = [c for group in batches(mixed(cols),engine) for c in group]
        assert len(cards)==6
        for card,expected in zip(cards,samples):
            assert card['lines'][0]['text']==expected[0]
            assert card['specHints']==([] if expected[1]=='黑色' else [expected[1]])
            assert card['labelPrice']==(expected[2][1:] if expected[2].startswith('￥') else None)
            print(expected[0], [l['text'] for l in card['lines']], card['specHints'], card['labelPrice'])
    for texts in [('¥99','¥20'),('券后','¥29'),('¥20起',),('16G8G','¥4899'),('120抽',)]:
        assert fields([dict(text=t,confidence=1) for t in texts])['review']
    try:
        grid(np.full((300,300,3),255,dtype=np.uint8))
    except ValueError:
        pass
    else:
        raise AssertionError('blank screenshot')
    if len(sys.argv)>2:
        from pathlib import Path
        truth = json.loads(Path(__file__).with_name('jd-gpu.json').read_text(encoding='utf8'))
        groups = [json.loads(line) for line in Path(sys.argv[2]).read_text(encoding='utf8').splitlines()]
        cards = [c for group in groups for c in group['cards']]
        assert len(groups[0]['cards'])==2 and len(cards)==48
        assert cards[4]['review'] and cards[24]['review']
        filled = 0
        for c,price in zip(cards,sum(truth['prices'],[]),strict=True):
            if c['labelPrice'] is not None:
                assert float(c['labelPrice'])==price
                filled+=1
        print('first, total, filled',groups[0]['seconds'],groups[-1]['seconds'],filled)
        assert filled>=40
