import { Zip, ZipPassThrough, strToU8 } from './vendor/zip.mjs';

function safe(value) {
  return String(value || '未编号').replace(/[^\p{L}\p{N}_-]/gu, '_');
}

export async function exportDay(records) {
  if (!records.length) return;
  const chunks = [];
  const archive = new Zip((error, bytes) => {
    if (error) throw error;
    chunks.push(bytes);
  });
  const manifest = [];
  for (const [index, row] of records.entries()) {
    const folder = String(index + 1).padStart(3, '0') + '_' + safe(row.route) + '_' + safe(row.id);
    const { photos, ...metadata } = row;
    const filenames = [];
    for (const [slot, photo] of photos.entries()) {
      if (!(photo instanceof Blob)) throw Error('照片不完整，请先核对 ' + row.route + ' 号。');
      const ext = photo.type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'jpg';
      const filename = folder + '/' + (slot + 1) + '-' + ['面单','投递位置','补充凭证'][slot] + '.' + ext;
      const entry = new ZipPassThrough(filename);
      archive.add(entry);
      for (let start = 0; start < photo.size; start += 1048576) {
        entry.push(new Uint8Array(await photo.slice(start,start+1048576).arrayBuffer()));
      }
      entry.push(new Uint8Array(), true);
      filenames.push(filename);
    }
    manifest.push({...metadata, photos:filenames});
  }
  const indexFile = new ZipPassThrough('派送清单.json');
  archive.add(indexFile);
  indexFile.push(strToU8(JSON.stringify(manifest,null,2)),true);
  archive.end();
  const url = URL.createObjectURL(new Blob(chunks,{type:'application/zip'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = '路册-'+safe(records[0].day)+'.zip';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),120000);
}
