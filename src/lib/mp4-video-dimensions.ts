import type {Buffer} from 'node:buffer';

function* boxes(bytes:Buffer){
 for(let offset=0;offset<bytes.length;){
  if(bytes.length-offset<8)throw Error('Incomplete MP4 box');
  const type=bytes.toString('latin1',offset+4,offset+8);
  let size=bytes.readUInt32BE(offset),header=8;
  if(size===1){
   header=16;
   if(bytes.length-offset<header)throw Error('Incomplete MP4 box');
   const extended=bytes.readBigUInt64BE(offset+8);
   if(extended>BigInt(bytes.length-offset))throw Error('Invalid MP4 box size');
   size=Number(extended);
  }else if(size===0)size=bytes.length-offset;
  if(size<header||size>bytes.length-offset)throw Error('Invalid MP4 box size');
  yield {type,data:bytes.subarray(offset+header,offset+size)};
  offset+=size;
 }
}

function findBox(bytes:Buffer,type:string){
 for(const box of boxes(bytes))if(box.type===type)return box.data;
}

function trackDimensions(header:Buffer){
 // Track header v1 uses wider timestamps and duration before the display matrix.
 const version=header[0];
 if(version!==0&&version!==1)return null;
 const matrix=version===1?52:40;
 if(header.length<matrix+44)return null;
 const unit=65536;
 const width=header.readUInt32BE(matrix+36)/unit;
 const height=header.readUInt32BE(matrix+40)/unit;
 if(!width||!height)return null;
 const coefficient=(offset:number)=>Math.abs(header.readInt32BE(matrix+offset)/unit);
 // Apply the display matrix. Many phone MP4s store landscape pixels and rotate them here.
 const displayWidth=Math.round(width*coefficient(0)+height*coefficient(12));
 const displayHeight=Math.round(width*coefficient(4)+height*coefficient(16));
 return displayWidth&&displayHeight?{width:displayWidth,height:displayHeight}:null;
}

export function mp4VideoDimensions(bytes:Buffer){
 try{
  if(bytes.toString('latin1',4,8)!=='ftyp')return null;
  let movie:Buffer|undefined,hasMedia=false;
  for(const box of boxes(bytes)){
   if(box.type==='ftyp'&&box.data.length<8)return null;
   if(box.type==='moov')movie??=box.data;
   if(box.type==='mdat'&&box.data.length>0)hasMedia=true;
  }
  if(!movie||!hasMedia)return null;
  let fallback:{width:number;height:number}|null=null;
  for(const track of boxes(movie)){
   if(track.type!=='trak')continue;
   const media=findBox(track.data,'mdia'),header=findBox(track.data,'tkhd');
   if(!media||!header||findBox(media,'hdlr')?.toString('latin1',8,12)!=='vide')continue;
   const dimensions=trackDimensions(header);
   if(!dimensions)continue;
   if(header[3]&1)return dimensions;
   fallback??=dimensions;
  }
  return fallback;
 }catch{return null}
}
