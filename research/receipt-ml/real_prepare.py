"""Download a pinned public CC BY-SA dataset to an ephemeral directory.
No real receipt, annotation or OCR content is published, cached in Actions or used for fitting."""
import argparse,hashlib,json
from pathlib import Path
from datasets import load_dataset
from PIL import ImageOps

DATASET="icoxfog417/biz-doc-vqa"
REVISION="185fad5b76d9340f41c6fb2924145ecf7b1c60be"

def main(directory):
    out=Path(directory)
    out.mkdir(mode=0o700,parents=False,exist_ok=False)
    ds=load_dataset(DATASET,revision=REVISION,split="train",cache_dir=str(out/"hf-cache"))
    if len(ds)!=624:raise ValueError("unexpected annotation count")
    by_image={}
    for row in ds:
        if row["document_type"]!="RECEIPT" or row["language"]!="ja":
            raise ValueError("unexpected scope")
        im=ImageOps.exif_transpose(row["image"]).convert("RGB")
        ident=hashlib.sha256(str(im.size).encode()+im.tobytes()).hexdigest()
        if ident not in by_image:
            name=f"receipt-{len(by_image):03d}.jpg"
            im.save(out/name,quality=97,subsampling=0)
            by_image[ident]={"file":name,"qa":[]}
        by_image[ident]["qa"].append({"question":row["question"],"answers":row["answers"]})
    records=list(by_image.values())
    if len(records)!=116:raise ValueError("unexpected distinct image count: "+str(len(records)))
    (out/"manifest.json").write_text(json.dumps({"dataset":DATASET,"revision":REVISION,"license":"CC-BY-SA-4.0","records":records},ensure_ascii=False),encoding="utf-8")
    print("REAL_RECEIPT_DATASET "+json.dumps({"dataset":DATASET,"revision":REVISION,"images":len(records),"annotations":len(ds)}),flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("directory");main(p.parse_args().directory)
