import test from 'node:test'
import assert from 'node:assert/strict'
import {register} from 'node:module'
import {readFile} from 'node:fs/promises'
import {PDFDocument} from 'pdf-lib'
register('./ts-server-loader.mjs',import.meta.url)
const {certificateName,renderCertificateDocument,CertificateInputError,certificateTemplateVersion,certificateTemplateSha256}=await import('../lib/certificate-renderer.ts')
test('certificate names preserve accents and reject control characters, markup and invalid fields',()=>{
 assert.equal(certificateName('  María   Núñez  '),'María Núñez')
 assert.equal(certificateName('Jose\u0301 Álvarez'),'José Álvarez')
 for(const value of [null,1,'A','<script>alert(1)</script>','José\nNúñez','Ana\u202eRuiz','A'.repeat(161),'../secreto','Juan 123'])assert.throws(()=>certificateName(value),CertificateInputError)
})
test('PDF renderer produces A4 landscape and fits long/accented names without the private signature in CI',async()=>{
 const doc=await PDFDocument.create();doc.addPage([297*72/25.4,210*72/25.4]);doc.setCreationDate(new Date('2026-12-10T00:00:00Z'))
 const a={base:await doc.save(),font:await readFile('assets/certificates/LibreCaslonText-Regular.ttf')}
 for(const name of ['María de los Ángeles Núñez','José Peña de Ávila','María de los Ángeles Fernández González de la Santísima Trinidad y del Sagrado Corazón']) {
   const bytes=await renderCertificateDocument(name,a),pdf=await PDFDocument.load(bytes)
   assert.equal(pdf.getPageCount(),1);const size=pdf.getPage(0).getSize();assert.ok(Math.abs(size.width-841.8898)<.01);assert.ok(Math.abs(size.height-595.2756)<.01)
   assert.equal(pdf.getSubject(),certificateTemplateVersion);assert.match(certificateTemplateVersion,/v7-barca-pez-6/);assert.equal(certificateTemplateSha256,'e6c2887c9e1eafa90755518f80f0460336b47a475a2b3fcbe90e7a86000f611c')
   assert.equal(pdf.getTitle(),'Certificado de participación - '+name);assert.doesNotMatch(pdf.getTitle(),/Francisco Mercado/)
 }
 await assert.rejects(renderCertificateDocument('A'.repeat(150),a),CertificateInputError)
})
