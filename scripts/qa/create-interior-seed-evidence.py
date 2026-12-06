"""Create clearly synthetic upload bytes for the authorized test tenant only."""
from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4

target = Path('tmp/pdfs/interior-seed-software-verification.pdf')
target.parent.mkdir(parents=True, exist_ok=True)
c = canvas.Canvas(str(target), pagesize=A4)
c.setTitle('SEED SOFTWARE TEST ONLY - NOT A CUSTOMER SIGNATURE')
c.setFont('Helvetica-Bold', 22)
c.drawString(48, 770, 'SEED / SOFTWARE TEST ONLY')
c.setFont('Helvetica', 12)
for i, line in enumerate([
    'Bella Interior - owner-authorized test tenant',
    'Fixture date: 2026-12-06',
    'Purpose: verify upload, SHA-256, approval and durable readback.',
    'NOT a physical inspection, customer signature or legal acceptance.',
    'This file does not certify a real site, workshop or delivered product.',
]):
    c.drawString(48, 720 - i * 28, line)
c.setStrokeColorRGB(0.8, 0.1, 0.1)
c.rect(40, 550, 515, 240)
c.save()
print(target.resolve())
