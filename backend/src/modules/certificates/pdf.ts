import PDFDocument from 'pdfkit';

/** A4 landscape certificate in the site's palette. Returns the PDF bytes. */
export function renderCertificatePdf(p: { name: string; itemTitle: string; certificateNumber: string; issuedAt: Date; verifyUrl: string; teamName?: string | null }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, info: { Title: `SWISF 2027 Certificate ${p.certificateNumber}`, Author: 'SWISF 2027 Organising Committee' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const W = doc.page.width;
    const H = doc.page.height;
    doc.rect(0, 0, W, H).fill('#FAF6EE');
    doc.lineWidth(3).strokeColor('#C9A24A').rect(24, 24, W - 48, H - 48).stroke();
    doc.lineWidth(1).strokeColor('#E6CF94').rect(34, 34, W - 68, H - 68).stroke();
    doc.rect(24, 24, W - 48, 70).fill('#0E1A3D');
    doc.fillColor('#E6CF94').font('Times-Roman').fontSize(30).text('S U N R A Y', 0, 40, { align: 'center', width: W });
    doc.rect(24, 94, W - 48, 4).fill('#E07B39');

    doc.fillColor('#0E1A3D').font('Times-Roman').fontSize(14).text('WORLD INNOVATION SUMMIT & FESTIVAL 2027 · SHILLONG, MEGHALAYA', 0, 125, { align: 'center', width: W, characterSpacing: 1.5 });
    doc.fillColor('#E07B39').font('Times-Bold').fontSize(40).text('Certificate of Participation', 0, 165, { align: 'center', width: W });
    doc.fillColor('#4A5068').font('Helvetica').fontSize(14).text('This is to certify that', 0, 230, { align: 'center', width: W });
    doc.fillColor('#0E1A3D').font('Times-Bold').fontSize(34).text(p.name, 60, 260, { align: 'center', width: W - 120 });
    doc.fillColor('#4A5068').font('Helvetica').fontSize(14).text(p.teamName ? `as a member of team “${p.teamName}”, took part in` : 'took part in', 0, 315, { align: 'center', width: W });
    doc.fillColor('#0E1A3D').font('Times-Bold').fontSize(22).text(p.itemTitle, 60, 342, { align: 'center', width: W - 120 });
    doc.fillColor('#4A5068').font('Helvetica').fontSize(12).text('at SUNRAY – World Innovation Summit & Festival 2027, organised by E-Cell, NIT Meghalaya.', 0, 385, { align: 'center', width: W });

    const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' }).format(p.issuedAt);
    doc.fontSize(10).fillColor('#4A5068');
    doc.text(`Certificate No. ${p.certificateNumber}`, 70, H - 110);
    doc.text(`Issued ${date}`, 70, H - 95);
    doc.text(`Verify at ${p.verifyUrl}`, 70, H - 80, { width: W / 2 });
    doc.strokeColor('#0E1A3D').lineWidth(0.8).moveTo(W - 300, H - 100).lineTo(W - 70, H - 100).stroke();
    doc.text('SWISF 2027 Organising Committee', W - 300, H - 92, { width: 230, align: 'center' });
    doc.end();
  });
}
