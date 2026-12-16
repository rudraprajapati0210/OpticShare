/* Protocol v1. ASCII envelopes, CRC over header and body. */
const limit=5*1024*1024, maxCount=Math.ceil(limit/200)
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true})
const table=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++) n=(n>>>1)^((n&1)?0xedb88320:0)
  return n
})
function crc(bytes,c=0xffffffff){
  for(const b of bytes)c=table[(c^b)&255]^(c>>>8)
  return c>>>0
}
const hex=n=>(~n>>>0).toString(16).padStart(8,'0')
const pack=b=>btoa(String.fromCharCode(...b)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
const unpack=s=>Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')),x=>x.charCodeAt(0))
const wait=()=>new Promise(r=>setTimeout(r,0))
function check(ok,msg='Invalid transfer data'){if(!ok)throw Error(msg)}
async function digest(b,sha=!!crypto.subtle){
  if(sha){
    check(crypto.subtle,'SHA-256 needs a secure context. Reopen on HTTPS or localhost.')
    return pack(new Uint8Array(await crypto.subtle.digest('SHA-256',b)))
  }
  let c=0xffffffff
  for(let i=0;i<b.length;i+=131072){c=crc(b.subarray(i,i+131072),c);await wait()}
  return hex(c)
}
// Limit decompressed output to the advertised original size.
async function transform(b,stream,cap){
  const reader=new Blob([b]).stream().pipeThrough(stream).getReader()
  const out=new Uint8Array(cap)
  let offset=0
  while(true){
    const {done,value}=await reader.read()
    if(done)return out.subarray(0,offset)
    if(offset+value.length>cap){reader.cancel().catch(()=>{});return null}
    out.set(value,offset);offset+=value.length
  }
}
async function prepare(file){
  check(file.size<=limit,'Choose a file up to 5 MiB. Larger files take too long to scan.')
  const raw=new Uint8Array(await file.arrayBuffer())
  let bytes=raw
  if(raw.length && typeof CompressionStream!=='undefined'){
    try{bytes=await transform(raw,new CompressionStream('deflate'),raw.length-1)||raw}catch{}
  }
  return {bytes,info:{name:file.name,type:file.type,size:raw.length,length:bytes.length,zip:bytes!==raw,hash:await digest(raw)}}
}
function envelope(id,kind,index,total,body){
  const s=['OS1',id,kind,index,total,pack(body)].join('.')
  return s+'.'+hex(crc(encoder.encode(s)))
}
// Systematic fountain code. Every fourth slot is a new seeded repair.
function indices(seed,degree,total){
  const set=new Set()
  while(set.size<degree){
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5
    set.add((seed>>>0)%total)
  }
  return [...set]
}
function xor(out,part){for(let i=0;i<part.length;i++)out[i]^=part[i]}
// Eight sequential chunk IDs per stripe. P is XOR, Q is a weighted
// XOR over GF(256). Any eight distinct symbols of ten recover the stripe.
function mul(a,b){
  let v=0
  while(b){if(b&1)v^=a;b>>>=1;a=(a<<1)^((a&128)?0x11d:0)}
  return v
}
function addScaled(out,part,weight){
  if(weight===1)return xor(out,part)
  for(let j=0;j<part.length;j++)out[j]^=mul(part[j],weight)
}
function inverse(x){
  for(let i=1;i<256;i++)if(mul(x,i)===1)return i
  throw Error('Invalid repair coefficient')
}
function session({bytes,info},chunk,fountain=false,id=pack(crypto.getRandomValues(new Uint8Array(9))),bundle=1){
  const total=Math.max(1,Math.ceil(bytes.length/chunk))
  const meta=envelope(id,'M',0,total,encoder.encode(JSON.stringify({...info,chunk,total})))
  check(meta.length<=1200,'Shorten the filename and try again.')
  // Batch consecutive original IDs without changing their size or session.
  // A pair of parity frames can recover an entire missing two-ID packet.
  if(fountain||chunk*bundle>1200||![1,2,4].includes(bundle))bundle=1
  const stride=8/bundle+2
  const slots=fountain?total+Math.ceil(total/3):Math.ceil(total/bundle)+(total===1?0:2*Math.ceil(total/8))
  const blocks=slots+Math.ceil(slots/10)
  const part=i=>bytes.subarray(i*chunk,(i+1)*chunk)
  function frame(k,round=1){
    if(k%11===0)return meta
    let j=k-1-Math.floor(k/11)
    if(!fountain){
      const base=Math.floor(j/stride)*8,count=Math.min(8,total-base)
      const packets=Math.ceil(count/bundle)
      // Rotate the positions on later loops to break periodic camera misses.
      const pos=(j%stride+round-1)%(packets+2)
      if(pos>=packets&&total>1){
        const parity=new Uint8Array(chunk),weighted=pos>packets
        for(let t=0;t<count;t++)addScaled(parity,part(base+t),weighted?t+1:1)
        return envelope(id,weighted?'Q':'P',base,total,parity)
      }
      j=total===1?0:base+pos*bundle
      if(bundle>1&&total-j>1)return envelope(id,'B',j+'-'+chunk,total,bytes.subarray(j*chunk,(j+bundle)*chunk))
    }
    if(fountain&&(j%4===3||j===slots-1)){
      const seed=(Math.imul(round*slots+j,2654435761)>>>0)||1
      const degree=Math.min(total,[2,3,2,5,8,3,12,4][(seed>>>20)%8])
      const parity=new Uint8Array(chunk)
      for(const i of indices(seed,degree,total))xor(parity,part(i))
      return envelope(id,'F',seed+'-'+degree,total,parity)
    }
    const i=fountain?j-Math.floor(j/4):j
    return envelope(id,'D',i,total,part(i))
  }
  function position(i){
    const j=fountain?i+Math.floor(i/3):Math.floor(i/8)*stride+Math.floor(i%8/bundle)
    return j+1+Math.floor(j/10)
  }
  return {id,blocks,frame,total,chunk,position}
}
function parse(s){
  if(typeof s!=='string'||s.length>1800||!/^OS1\.[\w-]{12}\.[MDFPQB]\.\d{1,10}(-\d{1,3})?\.\d{1,5}\.[\w-]*\.[a-f0-9]{8}$/.test(s))return
  const [,id,kind,a,b,p,c]=s.split('.'),i=+a,n=+b
  if(!n||n>maxCount||hex(crc(encoder.encode(s.slice(0,-9))))!==c)return
  try{
    const data=unpack(p)
    if(kind==='B'){
      const [base,width]=a.split('-').map(Number)
      if(!width||width<200||width>600||data.length<=width||data.length>1200)return
      const count=Math.ceil(data.length/width)
      if(count>4||base+count>n||base%8+count>8||base+count<n&&data.length%width)return
      return {id,n,i:base,data,width}
    }
    if(kind==='F'){
      const [seed,d]=a.split('-').map(Number)
      if(!seed||seed>4294967295||!d||d>Math.min(n,12)||data.length<200||data.length>1200)return
      return {id,n,data,key:a,ids:indices(seed,d,n)}
    }
    if(!Number.isInteger(i)||i>=n)return
    if(kind==='P'||kind==='Q'){
      if(i%8||data.length<200||data.length>1200)return
      return {id,i,n,data,repair:kind}
    }
    if(kind==='D'){
      if(data.length>1200||(i<n-1&&data.length<200))return
      return {id,i,n,data}
    }
    const m=JSON.parse(decoder.decode(data))
    const {name,type,size,length,zip,hash,chunk,total}=m
    if(i||typeof name!=='string'||!name||typeof type!=='string'||!/^[\x20-\x7e]*$/.test(type)||
       ![size,length,chunk].every(Number.isSafeInteger)||size>limit||length<0||length>size||
       typeof zip!=='boolean'||zip!==(length<size)||chunk<200||chunk>1200||n!==total||
       n!==Math.max(1,Math.ceil(length/chunk))||typeof hash!=='string'||!/^([a-f0-9]{8}|[\w-]{43})$/.test(hash))return
    return {id,n,m}
  }catch{}
}
class Collector{
  stripes=new Map()
  recovered=0
  repair(base){
    const pair=this.stripes.get(base)
    if(!pair||!this.meta)return
    const {chunk,length}=this.meta
    const end=Math.min(base+8,this.count),missing=[]
    for(let i=base;i<end;i++)if(!this.parts.has(i))missing.push(i)
    if(!missing.length){this.stripes.delete(base);return}
    if(missing.length>2||missing.length===2&&!(pair.P&&pair.Q))return
    const p=pair.P?.slice(),q=pair.Q?.slice()
    check((!p||p.length===chunk)&&(!q||q.length===chunk))
    for(let i=base;i<end;i++){
      const part=this.parts.get(i)
      if(!part)continue
      if(p)xor(p,part)
      if(q)addScaled(q,part,i-base+1)
    }
    const save=(i,data)=>{
      const bytes=data.subarray(0,Math.min(chunk,length-i*chunk))
      this.parts.set(i,bytes);this.sum+=bytes.length;this.recovered++
    }
    const [a,b]=missing,x=a-base+1,y=b-base+1
    if(b!==undefined){
      // P=A+B, Q=xA+yB, so A=(Q+yP)/(x+y).
      const inv=inverse(x^y)
      for(let j=0;j<chunk;j++){
        q[j]=mul(q[j]^mul(y,p[j]),inv)
        p[j]^=q[j]
      }
      save(a,q);save(b,p)
    }else if(p)save(a,p)
    else{
      const inv=inverse(x)
      for(let j=0;j<chunk;j++)q[j]=mul(q[j],inv)
      save(a,q)
    }
    this.stripes.delete(base)
  }
  equations=new Map()
  // Peeling is bounded per turn so a burst of recoveries cannot stall capture.
  peel(){
    if(!this.meta)return
    const {length,chunk}=this.meta
    let again=true,budget=48
    while(again&&budget>0){
      again=false
      for(const [key,f] of this.equations){
        if(f.data.length!==chunk){this.equations.delete(key);continue}
        const missing=f.ids.filter(i=>!this.parts.has(i))
        if(missing.length>1)continue
        this.equations.delete(key)
        if(!missing.length)continue
        const i=missing[0]
        for(const j of f.ids)if(j!==i)xor(f.data,this.parts.get(j))
        const bytes=f.data.subarray(0,Math.min(chunk,length-i*chunk))
        this.parts.set(i,bytes);this.sum+=bytes.length
        again=true
        if(!--budget)break
      }
    }
  }
  parts=new Map()
  count=0
  sum=0
  accept(s){
    const f=parse(s)
    if(!f||this.id&&this.id!==f.id)return false
    if(!this.id){this.id=f.id;this.count=f.n}
    if(this.count!==f.n)return false
    if(f.repair){
      const pair=this.stripes.get(f.i)||{}
      if(pair[f.repair])return false
      pair[f.repair]=f.data
      this.stripes.set(f.i,pair)
      this.repair(f.i)
    }else if(f.ids){
      if(this.equations.has(f.key))return false
      if(this.equations.size>=512)this.equations.delete(this.equations.keys().next().value)
      this.equations.set(f.key,f)
    }else if(f.m){
      if(this.meta)return false
      this.meta=f.m
      for(const base of this.stripes.keys())this.repair(base)
    }else{
      if(!f.width&&this.parts.has(f.i))return false
      let fresh=false
      const step=f.width||f.data.length||1
      for(let j=0;j<Math.max(1,f.data.length);j+=step){
        const index=f.i+j/step
        if(this.parts.has(index))continue
        const bytes=f.data.subarray(j,j+step)
        check(this.sum+bytes.length<=limit)
        this.parts.set(index,bytes);this.sum+=bytes.length;fresh=true
      }
      if(!fresh)return false
      this.repair(f.i-f.i%8)
    }
    this.peel()
    return true
  }
  get ready(){return !!this.meta&&this.parts.size===this.count}
  async finish(){
    const m=this.meta
    check(this.ready&&this.sum===m.length)
    let b=new Uint8Array(m.length)
    for(let i=0;i<this.count;i++){
      const part=this.parts.get(i)
      check(part.length===Math.min(m.chunk,m.length-i*m.chunk))
      b.set(part,i*m.chunk)
      if(i%1024===0)await wait()
    }
    if(m.zip){
      check(typeof DecompressionStream!=='undefined','Update your browser to unpack this file.')
      b=await transform(b,new DecompressionStream('deflate'),m.size)
    }
    check(b&&b.length===m.size&&await digest(b,m.hash.length===43)===m.hash,'Checksum failed. Reset and scan again.')
    return new Blob([b],{type:m.type})
  }
}
async function selfTest(){
  check(hex(crc(encoder.encode('123456789')))==='cbf43926')
  for(const input of [new Uint8Array(),new Uint8Array(5012),crypto.getRandomValues(new Uint8Array(16381))]){
    const file=new File([input],'光 & 📦.dat',{type:'application/octet-stream'})
    const p=await prepare(file), tx=session(p,600), rx=new Collector()
    if(input.length===5012&&typeof CompressionStream!=='undefined')check(p.info.zip,'Deflate failed')
    const first=tx.frame(1)
    check(!rx.accept(first.slice(0,-1)+'!')&&!rx.accept(first.replace('.D.','.M.')))
    check(rx.accept(first)&&!rx.accept(first)&&!rx.accept(session(p,600).frame(0)))
    for(let k=tx.blocks-1;k>=0;k--)rx.accept(tx.frame(k))
    const result=await rx.finish()
    check(rx.meta.name===file.name&&result.type===file.type&&await digest(new Uint8Array(await result.arrayBuffer()))===await digest(input))
    rx.meta.hash='deadbeef'
    check(await rx.finish().then(()=>false,()=>true))
  }
  console.info('OpticShare • protocol self-tests passed')
  return true
}
Object.assign(globalThis,{opticTest:selfTest})
