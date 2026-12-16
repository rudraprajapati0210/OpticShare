/* Camera. Every async callback belongs to one capture generation. */
let stream,scanner,detector,tick,cam=0,facing='environment',light=false,rx,statsTimer,downloadURL
const video=$('video'),surface=document.createElement('canvas')
const ctx=surface.getContext('2d',{willReadFrequently:true})
function closeCamera(){
  cam++;clearTimeout(tick);scanner?.terminate();scanner=null;detector=null
  stream?.getTracks().forEach(t=>t.stop());stream=null;video.srcObject=null
  $('torch').hidden=true;light=false;$('torch').textContent='Torch off'
}
function stopReceiver(){
  closeCamera();clearInterval(statsTimer)
  if(downloadURL)URL.revokeObjectURL(downloadURL)
  downloadURL=null;rx=null
}
function startReceiver(){
  stopReceiver();rx=new Collector()
  if(typeof initProgress==='function')initProgress()
  openCamera()
}
$('reset').onclick=startReceiver
$('retry').onclick=()=>openCamera()
$('flip').onclick=()=>{facing=facing==='environment'?'user':'environment';openCamera()}
$('torch').onclick=async()=>{
  const token=cam
  try{
    await stream.getVideoTracks()[0].applyConstraints({advanced:[{torch:!light}]})
    if(token===cam){light=!light;$('torch').textContent=light?'Torch on':'Torch off'}
  }catch{if(token===cam)$('tip').textContent='Torch unavailable. Try brighter room lighting.'}
}
function cameraError(e){
  closeCamera()
  $('state').textContent='Camera unavailable'
  $('retry').hidden=false
  const secure='Open in a full browser on HTTPS or localhost. Some browsers block camera access to saved files.'
  $('tip').textContent=({
    NotAllowedError:'Allow camera access in browser and device settings, then retry. '+secure,
    SecurityError:secure,Context:secure,
    NotFoundError:'No camera found. Connect a camera or try a different device.',
    NotReadableError:'Close other apps that may be using the camera, then retry.',
    OverconstrainedError:'Switch cameras or try another device.'
  })[e.name]||'Check camera permissions, close other camera apps and retry. '+secure
}
async function openCamera(){
  closeCamera()
  const token=cam
  $('retry').hidden=true;$('state').textContent='Starting camera…';$('tip').textContent=''
  if(!globalThis.isSecureContext||!navigator.mediaDevices?.getUserMedia)return cameraError({name:'Context'})
  try{
    const s=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:facing},width:{ideal:1920},height:{ideal:1080}}})
    if(cam!==token){s.getTracks().forEach(t=>t.stop());return}
    stream=s;video.srcObject=s
    const t=s.getVideoTracks()[0],caps=t.getCapabilities?.()||{}
    t.onended=()=>{if(cam===token)cameraError({name:'NotReadableError'})}
    $('torch').hidden=!caps.torch
    if(caps.focusMode?.includes('continuous'))t.applyConstraints({advanced:[{focusMode:'continuous'}]}).catch(()=>{})
    await video.play()
    if(cam!==token)return
    try{detector=new BarcodeDetector({formats:['qr_code']})}catch{}
    try{
      scanner=workerFor('decoder',function(){
        self.onmessage=({data:{pixels,w}})=>{
          try{self.postMessage(jsQR(pixels,w,w,{inversionAttempts:'dontInvert'})?.data||'')}
          catch{self.postMessage('')}
        }
      })
    }catch{}
    $('state').textContent='Scanning…'
    $('tip').textContent='Fit the entire white square inside the guides.'
    capture(token)
  }catch(e){if(cam===token)cameraError(e)}
}
async function decodeImage(w){
  if(detector){
    try{
      const codes=await detector.detect(surface)
      const match=codes.find(code=>code.rawValue?.startsWith('OS1.'))
      if(match)return match.rawValue
    }catch{detector=null}
  }
  const pixels=ctx.getImageData(0,0,w,w).data
  if(scanner)return new Promise(resolve=>{
    scanner.onmessage=e=>resolve(e.data)
    scanner.onerror=()=>{scanner?.terminate();scanner=null;resolve('')}
    scanner.postMessage({pixels,w},[pixels.buffer])
  })
  return jsQR(pixels,w,w,{inversionAttempts:'dontInvert'})?.data
}
async function capture(token,last=-1,miss=0,previous=''){
  if(cam!==token)return
  let now=video.currentTime
  if(video.readyState>=2&&last!==now){
    const w=video.videoWidth,h=video.videoHeight,side=Math.min(w,h)
    const size=miss%5===4?side:Math.min(side,miss%5>=2||rx.meta?.chunk>400?920:640)
    if(surface.width!==size)surface.width=surface.height=size
    let text
    try{
      ctx.drawImage(video,(w-side)/2,(h-side)/2,side,side,0,0,size,size)
      text=await decodeImage(size)
    }catch{}
    if(cam!==token)return
    miss=text?0:miss+1
    if(text&&text!==previous){
      try{
        const changed=rx.accept(text)
        if(typeof report==='function')report(changed)
      }catch(e){fail(e);return}
    }
    previous=text||''
    if(miss>=15)$('tip').textContent='Move closer, increase brightness or lower the sending speed.'
    if(cam===token&&miss===0&&performance.now()-lastProgress<5000)$('tip').textContent='Keep the whole code in view.'
  }
  if(token===cam)tick=setTimeout(()=>capture(token,now,miss,previous),last===now?12:4)
}
window.addEventListener('pagehide',()=>show('home'))
/* Progress and verification */
let historySamples,decodedCount,lastProgress,finishing
function initProgress(){
  historySamples=[];decodedCount=0;lastProgress=performance.now();finishing=false
  $('camera').hidden=false;$('download').hidden=true;$('download').removeAttribute('href')
  $('reset').textContent='Reset';$('receiving').classList.remove('done')
  renderProgress();stats();statsTimer=setInterval(stats,500)
}
function stats(){
  const now=performance.now()
  historySamples.push([now,decodedCount,rx.sum])
  if(historySamples.length>9)historySamples.shift()
  const [start,frames,bytes]=historySamples[0],elapsed=Math.max(.5,(now-start)/1000)
  const rate=(rx.sum-bytes)/elapsed
  $('decoded').textContent=((decodedCount-frames)/elapsed).toFixed(1)
  $('speed').textContent=sizestr(Math.round(rate))
  $('eta').textContent=rx.ready?'0s':rx.meta&&rate?'~'+time((rx.meta.length-rx.sum)/rate):'—'
  if(stream&&now-lastProgress>3500)$('tip').textContent=rx.meta&&!rx.sum?'Only file details detected. Fill the guides with the code, brighten the sender and lower speed to 5 fps.':'Move closer or use Jump to chunk ID on the sender.'
}
function renderProgress(){
  const n=rx.count,k=rx.parts.size
  $('incoming').textContent=rx.meta?rx.meta.name+' · '+sizestr(rx.meta.size):rx.id?'Waiting for file details…':'Waiting for a code…'
  $('counter').textContent=k+' / '+(n||'—')+' chunks received'
  $('percent').textContent=(n?Math.floor(k/n*100):0)+'%'
  $('bar').max=n||1;$('bar').value=k
  const map=$('map'),g=map.getContext('2d')
  g.clearRect(0,0,640,100)
  const group=Math.max(1,Math.ceil(n/640)),cols=64
  for(let i=0;i<n;i+=group){
    const j=i/group,x=j%cols*10,y=Math.floor(j/cols)*10
    let received=0
    for(let a=i;a<Math.min(n,i+group);a++)received+=Number(rx.parts.has(a))
    g.strokeStyle='#8c8b9f';g.strokeRect(x+.5,y+.5,7,7)
    g.fillStyle='#c0acff';g.fillRect(x,y,8,8*received/Math.min(group,n-i))
  }
  map.hidden=!n
  let first=0
  while(first<n&&rx.parts.has(first))first++
  $('legend').textContent=n?(first<n?'First missing ID #'+(first+1)+' · ':'')+rx.recovered+' repaired · '+sizestr(rx.sum)+' collected. Filled = received · Outline = missing · '+group+' chunk'+(group===1?'':'s')+' per cell':''
}
function endScan(){
  closeCamera();clearInterval(statsTimer);stats()
  $('camera').hidden=true;$('receiving').classList.add('done')
}
function fail(e){
  endScan();$('state').textContent='Verification failed'
  $('tip').textContent=e.message+' Reset to collect a fresh copy.'
}
async function report(changed){
  decodedCount++
  if(!changed||finishing)return
  if(rx.sum)lastProgress=performance.now()
  $('state').textContent=rx.meta&&!rx.parts.size?'File found · waiting for data':'Receiving…'
  renderProgress()
  if(!rx.ready)return
  finishing=true;endScan();$('state').textContent='Verifying…'
  const job=rx
  try{
    const blob=await job.finish()
    if(job!==rx)return
    downloadURL=URL.createObjectURL(blob)
    $('download').href=downloadURL;$('download').download=job.meta.name
    $('download').hidden=false;$('reset').textContent='Receive again'
    $('state').textContent='File verified'
    $('tip').textContent=(job.meta.hash.length===43?'SHA-256':'CRC32')+' matched. Save your file before leaving.'
  }catch(e){if(job===rx)fail(e)}
}
