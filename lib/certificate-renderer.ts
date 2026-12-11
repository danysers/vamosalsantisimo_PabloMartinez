import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {PDFDocument,rgb,type PDFFont} from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'

export const certificateTemplateVersion='taller-2026-v7-barca-pez-6-name-1'
export const certificateTemplateSha256='e6c2887c9e1eafa90755518f80f0460336b47a475a2b3fcbe90e7a86000f611c'
export class CertificateInputError extends Error {}
export function certificateName(value:unknown) {
  if(typeof value!=='string' || value.length>240 || /[\p{Cc}\p{Cf}]/u.test(value)) throw new CertificateInputError('Revisá el nombre del certificado.')
  const name=value.normalize('NFC').trim().replace(/\s+/gu,' ')
  if(name.length<2 || name.length>160 || !/^[\p{L}\p{M}][\p{L}\p{M} .,'’\-]*[\p{L}\p{M}.]$/u.test(name)) throw new CertificateInputError('Ingresá un nombre válido, de 2 a 160 caracteres.')
  return name
}
const mm=72/25.4, width=297*mm,height=210*mm
const scale=Math.min(width/1491,height/1055),ox=(width-1491*scale)/2,oy=(height-1055*scale)/2
let assets:Promise<{base:Uint8Array;font:Buffer}>|undefined
async function loadAssets() {
  assets??=(async()=>{
    const [art,font]=await Promise.all([readFile(process.env.CERTIFICATES_TEMPLATE_PATH||join(process.cwd(),'assets/certificates/approved.png')),readFile(join(process.cwd(),'assets/certificates/LibreCaslonText-Regular.ttf'))])
    if(createHash('sha256').update(art).digest('hex')!==certificateTemplateSha256) throw Error('Certificate template integrity failed')
    const doc=await PDFDocument.create(),page=doc.addPage([width,height]),image=await doc.embedPng(art)
    page.drawImage(image,{x:ox,y:oy,width:1491*scale,height:1055*scale})
    // Only the sample recipient ink is covered. Portrait, real signature,
    // authorities, ornament, fixed wording and underline are left untouched.
    page.drawRectangle({x:ox+785*scale,y:oy+(1055-553)*scale,width:425*scale,height:49*scale,color:rgb(250/255,244/255,235/255)})
    doc.setCreationDate(new Date('2026-12-10T00:00:00Z'));doc.setModificationDate(new Date('2026-12-10T00:00:00Z'))
    return {base:await doc.save(),font}
  })()
  return assets
}
function nameLayout(name:string,font:PDFFont) {
  const text='A: '+name,max=690*scale
  const supported=new Set(font.getCharacterSet())
  if([...text].some(c=>!supported.has(c.codePointAt(0)!))) throw new CertificateInputError('El nombre contiene un carácter que la tipografía no puede representar.')
  for(let size=24;size>=16;size--) if(font.widthOfTextAtSize(text,size)<=max) return {lines:[text],size}
  const words=text.split(' ')
  for(let size=16;size>=10;size-=0.5) {
    for(let i=1;i<words.length;i++) {
      const lines=[words.slice(0,i).join(' '),words.slice(i).join(' ')]
      if(lines.every(line=>font.widthOfTextAtSize(line,size)<=max)) return {lines,size}
    }
  }
  throw new CertificateInputError('El nombre es demasiado extenso para el espacio del certificado.')
}
export async function renderCertificate(nameValue:unknown) {
  const name=certificateName(nameValue)
  return renderCertificateDocument(name,await loadAssets())
}
// Pure renderer used by layout tests with a synthetic (unsigned) background.
// HTTP callers always use renderCertificate and its verified private template.
export async function renderCertificateDocument(nameValue:unknown,a:{base:Uint8Array;font:Uint8Array}) {
  const name=certificateName(nameValue),doc=await PDFDocument.load(a.base,{updateMetadata:false})
  doc.registerFontkit(fontkit)
  const font=await doc.embedFont(a.font,{subset:true}),layout=nameLayout(name,font),page=doc.getPage(0)
  layout.lines.forEach((line,i)=>{
    const baseline=layout.lines.length===1?544:512+i*32
    page.drawText(line,{font,size:layout.size,x:ox+1000*scale-font.widthOfTextAtSize(line,layout.size)/2,y:oy+(1055-baseline)*scale,color:rgb(145/255,16/255,48/255)})
  })
  doc.setTitle('Certificado de participación - '+name);doc.setAuthor('Vamos al Santísimo');doc.setSubject(certificateTemplateVersion)
  return Buffer.from(await doc.save())
}
