/* A Blob worker also works when index.html is opened through file://. */
'use strict';
window.KmerWorkerSource = `
onmessage = ({data}) => {
 const ends=[], lanes={};
 for(const r of data.rows){let i=ends.findIndex(e=>e<=r.start);if(i<0)i=ends.length;ends[i]=r.end;lanes[r.id]=i;}
 postMessage({id:data.id,lanes,count:ends.length});
};`;
