"""Make a self-contained edition using the pinned npm assets in NODE_MODULES."""
import base64
from hashlib import sha256
from html import escape
import json
from pathlib import Path
import re
import sys

from build import HERE, build


def main(modules: Path, output: Path):
    script = (HERE / 'local_ocr.js').read_text(encoding='utf-8')
    data = {}
    for key, path, digest in re.findall(r"(\w+): \['([^']+)','([0-9a-f]{64})'\]", script):
        raw = (modules / re.sub(r'@\d+\.\d+\.\d+/', '/', path)).read_bytes()
        if sha256(raw).hexdigest() != digest:
            raise ValueError(f'Unexpected file: {path}')
        data[key] = base64.b64encode(raw).decode('ascii')
    if len(data) != 5:
        raise ValueError('Missing OCR assets')
    licenses = ['Tesseract.js 6.0.1 · Tesseract.js-core 6.0.0 · Apache-2.0',
                'https://github.com/naptha/tesseract.js · https://github.com/tesseract-ocr/tessdata_fast',
                'chi_sim / eng · @tesseract.js-data 1.0.0 · Balearica · https://github.com/naptha/tessdata']
    for file in ['tesseract.js/LICENSE.md', 'tesseract.js-core/LICENSE',
                 'tesseract.js/dist/tesseract.min.js.LICENSE.txt', 'tesseract.js/dist/worker.min.js.LICENSE.txt']:
        licenses.append((modules / file).read_text(encoding='utf-8'))
    licenses.append((HERE / 'ocr-notices.txt').read_text(encoding='utf-8'))
    tag = '<script id="ocrAssets" type="application/json">' + json.dumps(data) + '</script>'
    notice = '<details><summary>本机识别组件许可</summary><pre>' + escape('\n'.join(licenses)) + '</pre></details>'
    output.write_text(build().replace('</head>', tag+'\n</head>', 1).replace('</footer>', notice+'</footer>', 1),
                      encoding='utf-8', newline='\n')


if __name__ == '__main__':
    main(Path(sys.argv[1]), Path(sys.argv[2]))
