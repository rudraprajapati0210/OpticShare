import {test,expect} from 'bun:test'
import {Window} from 'happy-dom'
import {createCanvas} from '@napi-rs/canvas'
const win=new Window({settings:{enableJavaScriptEvaluation:true,disableJavaScriptFileLoading:true}})
const html=await Bun.file('index.html').text()
win.document.write(html.replace(/<script[^>]*>[\s\S]*?<\/script>/g,''))
const canvases=new WeakMap()
win.HTMLCanvasElement.prototype.getContext=function(){
 let c=canvases.get(this)
 if(!c||c.width!==this.width||c.height!==this.height){c=createCanvas(this.width,this.height);canvases.set(this,c)}
 return c.getContext('2d')
}
Object.assign(win,{CompressionStream,DecompressionStream,Blob,File,Worker:undefined})
const scripts=[...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)]
const api=win.eval(scripts.map(x=>x[1]).join('\n;')+'\n;({selfTest,choose,$,show,jsQR,matrix,paint,prepare,session,Collector,run:(expr)=>eval(expr)})')
const {$,show,run}=api
test('ISC-7 reduced optical resolution',async()=>{
 let seed=123
 const fill=b=>b.map(()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed>>>24})
 const raw=fill(new Uint8Array(2400))
 const s=api.session(await api.prepare(new File([raw],'photo.jpg',{type:'image/jpeg'})),+$('chunk').value)
 const frames=Array.from({length:s.blocks},(_,k)=>{
   const canvas=win.document.createElement('canvas')
   api.paint(canvas,api.matrix(s.frame(k),'L'))
   return canvases.get(canvas)
 })
 for(const dim of [260,300,340]){
   const r=new api.Collector(),small=createCanvas(dim,dim),large=createCanvas(640,640)
   const g=large.getContext('2d'),a=small.getContext('2d')
   let elapsed=0
   for(let j=0;j<frames.length;j++){
     const c=frames[(j+Math.floor(frames.length/2))%frames.length]
     a.drawImage(c,0,0,dim,dim)
     g.fillStyle='#aaa';g.fillRect(0,0,640,640)
     g.filter='blur(1.65px)';g.drawImage(small,64,64,512,512)
     const start=performance.now()
     const code=api.jsQR(g.getImageData(0,0,640,640).data,640,640,{inversionAttempts:'dontInvert'})
     elapsed+=performance.now()-start
     if(code)r.accept(code.data)
   }
   console.log({dim,meta:!!r.meta,bytes:r.sum,total:raw.length,ms:Math.round(elapsed/frames.length)})
   {
     expect(r.ready).toBe(true)
     expect(Buffer.compare(raw,Buffer.from(await (await r.finish()).arrayBuffer()))).toBe(0)
   }
 }
},30000)
test('ISC-1 protocol',async()=>expect(await api.selfTest()).toBe(true))
test('ISC-8 changing density retains mixed partial packets',async()=>{
 const raw=crypto.getRandomValues(new Uint8Array(24000))
 const file=new File([raw],'batch')
 const prepared=await api.prepare(file)
 const base=api.session(prepared,200)
 const r=new api.Collector()
 r.accept(base.frame(1))
 for(const factor of [4,2,1]){
   const s=api.session(prepared,200,false,base.id,factor)
   console.log('chunks per QR',factor,'frames',s.blocks)
   for(let i=0;i<s.total;i++){
     const value=s.frame(s.position(i))
     const p=run('parse('+JSON.stringify(value)+')')
     expect(p.i<=i&&i<p.i+factor).toBe(true)
     if(i%3===factor%3)r.accept(value)
   }
 }
 r.accept(base.frame(0))
 expect(Buffer.compare(raw,Buffer.from(await (await r.finish()).arrayBuffer()))).toBe(0)
 show('sending');await api.choose(file)
 const id=run('tx.id')
 for(const v of ['4','2','1']){
   $('bundle').value=v;$('bundle').onchange()
   expect(run('tx.id')).toBe(id)
   expect(run('tx.blocks')).toBe(api.session(prepared,200,false,id,+v).blocks)
 }
 show('home')
},15000)
test('ISC-8 any two losses, late metadata, duplicates and jump',async()=>{
 const bytes=crypto.getRandomValues(new Uint8Array(3117))
 const file=new File([bytes],'mid.bin')
 const s=api.session(await api.prepare(file),200)
 const frames=Array.from({length:s.blocks},(_,k)=>s.frame(k))
 for(let a=1;a<=10;a++)for(let b=a+1;b<=10;b++){
   const rx=new api.Collector()
   for(let j=0;j<frames.length;j++){
     const k=(j+15)%frames.length
     if(k%11===0||k%11===a||k%11===b)continue
     rx.accept(frames[k]);rx.accept(frames[k])
   }
   expect(rx.ready).toBe(false)
   rx.accept(frames[0])
   expect(rx.ready).toBe(true)
   expect(Buffer.compare(bytes,Buffer.from(await (await rx.finish()).arrayBuffer()))).toBe(0)
 }
 show('sending')
 await api.choose(file)
 const id=run('tx.id')
 for(const fountain of [false,true]){
   $('fountain').checked=fountain
   $('wanted').value='14'
   $('seek').onsubmit({preventDefault(){}})
   expect(run('tx.id')).toBe(id)
   expect($('frame').textContent).toContain('Chunk #14 ')
   expect(run('paused')).toBe(true)
 }
 $('fountain').checked=false
 show('home')
},20000)
test('ISC-2 real sender canvas',async()=>{
 show('sending')
 await api.choose(new File([crypto.getRandomValues(new Uint8Array(3000))],'sample'))
 expect($('sendMsg').textContent).toBe('')
 const decode=()=>{
   const c=canvases.get($('qr'))
   return api.jsQR(c.getContext('2d').getImageData(0,0,c.width,c.height).data,c.width,c.height)?.data
 }
 expect(decode()).toBe(run('tx.frame(0)'))
 for(const level of ['L','M','Q','H']){
   $('chunk').value='1200';$('ecc').value=level;$('ecc').onchange()
   if(run('current')===0)run('display()')
   expect(decode()).toBe(run('tx.frame(1)'))
 }
 $('pause').click();await Bun.sleep(300);expect(run('current')).toBe(1)
 $('pause').click();await Bun.sleep(400);expect(run('current')).not.toBe(1)
 run('while(loop===1) display()')
 expect(run('loop')).toBe(2)
 show('home')
},20000)
test('ISC-3 camera crop, native and fallback',async()=>{
 const file=new File([crypto.getRandomValues(new Uint8Array(2200))],'cam.bin')
 const s=api.session(await api.prepare(file),600)
 const target=win.document.createElement('canvas')
 const context=run('ctx'),source=createCanvas(920,920).getContext('2d'),draw=source.drawImage.bind(source)
 context.getImageData=source.getImageData.bind(source)
 let stops=0,native=0,idx=0
 const track={stop:()=>stops++,getCapabilities:()=>({torch:true})}
 const video=$('video')
 Object.defineProperties(video,{videoWidth:{value:1080},videoHeight:{value:1080},readyState:{value:4},currentTime:{get:()=>++idx},srcObject:{writable:true},play:{value:async()=>{}}})
 Object.defineProperty(win,'isSecureContext',{value:true})
 Object.defineProperty(win.navigator,'mediaDevices',{value:{getUserMedia:async()=>({getTracks:()=>[track],getVideoTracks:()=>[track]})}})
 win.BarcodeDetector=class{detect(){native++;if(native===1)return [{rawValue:s.frame(1)}];throw Error()}}
 context.drawImage=(...args)=>{
   api.paint(target,api.matrix(s.frame(idx%s.blocks),'L'))
   draw(canvases.get(target),0,0,args.at(-1),args.at(-1))
 }
 show('receiving')
 for(let n=0;n<80&&!run('rx.ready');n++)await Bun.sleep(50)
 expect(native).toBe(2);expect(run('rx.ready')).toBe(true)
 show('home');expect(stops).toBe(1)
},15000)
test('ISC-4 verify downloads and reject damaged files',async()=>{
 let saved
 win.URL.createObjectURL=blob=>{saved=blob;return 'blob:local'}
 win.URL.revokeObjectURL=()=>{}
 for(const size of [5120,102400,1048576,5242880]){
   const bytes=new Uint8Array(size)
   for(let i=0;i<size;i+=65536)crypto.getRandomValues(bytes.subarray(i,i+65536))
   const file=new File([bytes],'Δ test.dat',{type:'application/octet-stream'})
   const s=api.session(await api.prepare(file),600)
   run('rx=new Collector();initProgress()')
   const r=run('rx')
   for(let k=s.blocks-1;k>=0;k--)r.accept(s.frame(k))
   await run('report(true)')
   expect($('percent').textContent).toBe('100%')
   expect($('download').download).toBe(file.name)
   expect(saved.type).toBe(file.type)
   expect(Buffer.compare(bytes,Buffer.from(await saved.arrayBuffer()))).toBe(0)
   run('initProgress()');r.parts.get(0)[0]^=1
   await run('report(true)')
   expect($('download').hidden).toBe(true)
   expect($('state').textContent).toBe('Verification failed')
   show('home')
 }
},30000)
test('ISC-5 permission and limits',async()=>{
 for(const [name,word] of Object.entries({NotAllowedError:'Allow',NotReadableError:'Close',NotFoundError:'No camera',Context:'HTTPS'})){
  run('cameraError({name:"'+name+'"})')
  expect($('tip').textContent).toContain(word)
  expect($('retry').hidden).toBe(false)
 }
 await api.choose({size:5242881})
 expect($('sendMsg').textContent).toContain('5 MiB')
 expect(html).toContain("connect-src 'none'")
 expect(win.document.querySelector('script[src],link[href],img[src]')).toBeNull()
 expect(html.match(/<script\b[^>]*\bsrc=/gi)).toBeNull()
 expect(html).toContain('orientation:landscape')
 expect(html).toContain('orientation:portrait')
})
test('ISC-6 seeded fountain',async()=>{
 for(const size of [0,400,800,1801,53000]){
   const bytes=crypto.getRandomValues(new Uint8Array(size))
   const s=api.session(await api.prepare(new File([bytes],'repair')),600,true)
   const r=new api.Collector()
   for(let round=1;round<=25&&!r.ready;round++){
     for(let k=1;k<s.blocks;k++){
       const code=s.frame(k,round)
       const [, ,kind,index]=code.split('.')
       if(kind==='D'&&+index%13===0)continue
       r.accept(code)
     }
     r.accept(s.frame(0))
   }
   expect(r.ready).toBe(true)
   expect(Buffer.compare(bytes,Buffer.from(await (await r.finish()).arrayBuffer()))).toBe(0)
 }
})
test('ISC-2 and ISC-3 embedded worker round trip',async()=>{
 const {runInNewContext}=await import('node:vm')
 const worker=(id,code)=>{
   const body=html.split("workerFor('"+id+"',")[1].split(/\n +\}\)\r?\n/)[0]
   const context={postMessage:(v)=>context.result=v,result:null}
   context.self=context
   runInNewContext(code+'\n;('+body+'\n})()',context)
   return data=>{context.self.onmessage({data});return context.result}
 }
 const generate=worker('generator',scripts[0][1])
 const decode=worker('decoder',scripts[1][1])
 const text='OS1.'+'1234567890'.repeat(80)
 const {cells}=generate({text,k:0,level:'L'})
 api.paint($('qr'),cells)
 const c=canvases.get($('qr')),w=c.width
 expect(decode({pixels:c.getContext('2d').getImageData(0,0,w,w).data,w})).toBe(text)
})
