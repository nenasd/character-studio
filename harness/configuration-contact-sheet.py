"""Make a QA montage from saved viewer frames; never changes the source frames."""
import json
import pathlib
import sys
import textwrap
from PIL import Image, ImageOps, ImageDraw, ImageFont

report = pathlib.Path(sys.argv[1]).resolve()
document = json.loads(report.read_text(encoding="utf-8"))
rows = document["results"]
columns, width, height = 4, 460, 390
canvas = Image.new("RGB", (columns * width, ((len(rows) + columns - 1) // columns) * height), "#202733")
draw = ImageDraw.Draw(canvas)
try:
    font = ImageFont.truetype("arial.ttf", 15)
except OSError:
    font = ImageFont.load_default()
for number, row in enumerate(rows):
    x, y = number % columns * width, number // columns * height
    draw.rectangle((x + 4, y + 4, x + width - 4, y + height - 4), fill="#303b4b")
    status = "display checks passed" if row.get("structuralChecksPassed") else "FAILED / needs review"
    title = f'{row["index"]}. {row["name"]}'
    draw.text((x + 12, y + 9), title, fill="white", font=font)
    draw.text((x + 12, y + 30), status, fill="#9de0ba" if row.get("structuralChecksPassed") else "#ffaaaa", font=font)
    image = pathlib.Path(row["dir"]) / (sys.argv[2] if len(sys.argv) > 2 else "front.png")
    if image.exists():
        with Image.open(image) as original:
            preview = ImageOps.contain(original.convert("RGB"), (width - 24, height - 68))
            canvas.paste(preview, (x + (width - preview.width) // 2, y + 57 + (height - 68 - preview.height) // 2))
    else:
        message = row.get("error", "Original-source export stopped; see extract.log")
        draw.multiline_text((x + 12, y + 75), "\n".join(textwrap.wrap(message, 48)), fill="#ffaaaa", font=font, spacing=5)
output = report.parent / ("contact-sheet-back.png" if len(sys.argv) > 2 else "contact-sheet.png")
canvas.save(output)
print(output)
