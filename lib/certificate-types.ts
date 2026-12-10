export type CertificateRecord={id:string;kind:string;name:string;status:string;revision:number;drive_url:string|null;error_code:string|null;downloadable:boolean;reference:string|null}
export type CertificatePanelData={confirmed:{reference:string;name:string;certificate_id:string|null;status:string|null}[];certificates:CertificateRecord[]}
