"""Offline JD benchmark. Run with rapidocr-onnxruntime==1.4.4 and Node 20+.
Uses bundled Chinese PP-OCRv4 ONNX models. No network or app changes.
The four annotated crops are each a 6x2 grid. This measures card reading,
not automatic grid detection. Timings exclude startup and JS scoring.
"""
import hashlib
import json
from pathlib import Path
import subprocess
import time

import cv2
from rapidocr_onnxruntime import RapidOCR

ROOT = Path(__file__).resolve().parent


def read_cards(image, batches, engine):
    cards = []
    for x, y, width, height in batches:
        for r in range(2):
            for c in range(6):
                left = x + round(width*c/6)
                top = y + round(height*r/2)
                # Skip banner and shop footer. Keep the two title lines and price.
                crop = image[top+round(height*.28):top+round(height*.44),
                             left:x+round(width*(c+1)/6)]
                enlarged = cv2.resize(crop, None, fx=3, fy=3, interpolation=cv2.INTER_CUBIC)
                lines, _ = engine(enlarged, use_cls=False)
                cards.append([dict(y=round(min(p[1] for p in box)/3, 1),
                                   text=text, confidence=round(float(score), 4))
                              for box, text, score in lines or []])
    return cards


SCORER = r"""
const fs = require('node:fs');
const parse = require('../../web/paste.js');
const {evaluate} = require('./score.js');
const truth = require('./jd-gpu.json');
const baseline = require('./prices-2026-12-30.json');
const cards = JSON.parse(fs.readFileSync(0,'utf8'));
if (truth.sha256 !== baseline.sha256 || cards.length !== truth.prices.flat().length)
  throw Error('fixture mismatch');
const rows = cards.map((lines,i)=>{
  // This JD layout wraps titles inside words. Preserve promo lines for price guards.
  const title = lines.filter(l=>l.y<36).map(l=>l.text).join('')
    .replace(/U[I1]tra/gi,'Ultra')
    .replace(/((?:RTX|GTX)\d{4})(?=\d{1,2}GB?)/gi,'$1 ')
    .replace(/(\d{4}Ti|OC|DUO|X\dW)(\d{1,2}GB?)/gi,'$1 $2')
    .replace(/(\dGB?)(?=Ultra|GDDR|DLSS)/gi,'$1 ');
  const text = [title,...lines.filter(l=>l.y>=36).map(l=>l.text)].join('\n');
  const row = parse.cardRow(text,1,i+1);
  return {name:row.name, price:row.price, gb:row.specs.vram_gb??null,
    blocked:!!(row.quoteNote || require('../../web/engine.js').quoteIssue({name:row.name}) || row.ambiguousPrice || row.warnings.some(w=>w.includes('多个显存版本'))),
    official:require('../../web/official.js').match(row.name)?.name??null};
});
console.log(JSON.stringify({baseline:evaluate(baseline.auto.rows,truth),
  paddle:evaluate(rows,truth),rows}));
"""


def main():
    fixture = json.loads((ROOT/'jd-gpu.json').read_text(encoding='utf8'))
    path = ROOT/fixture['image']
    if hashlib.sha256(path.read_bytes()).hexdigest() != fixture['sha256']:
        raise ValueError('Unexpected image')
    image = cv2.imread(str(path))
    cv2.setNumThreads(1)
    engine = RapidOCR(intra_op_num_threads=2, inter_op_num_threads=1)
    start = time.perf_counter()
    cards = read_cards(image, fixture['batches'], engine)
    elapsed = time.perf_counter()-start
    output = subprocess.check_output(['node', '-e', SCORER], cwd=ROOT,
                                     input=json.dumps(cards).encode())
    print(json.dumps(dict(json.loads(output), seconds=round(elapsed, 2), cards=cards),
                     ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
