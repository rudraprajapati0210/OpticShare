const read=(f:string)=>Bun.file(f.startsWith('node_modules/')?f:'src/'+f).text()
const min=(s:string)=>new Bun.Transpiler({loader:'js',minifyWhitespace:true,minifySyntax:true}).transformSync(s).replace(/<\/script/gi,'<\\/script')
const qr=await read('node_modules/qrcode-generator/dist/qrcode.js')
const sender=await read('sender.ts')
const generator=qr.slice(0,qr.indexOf('var qrcode'))+`/*
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
*/\n`+min(qr)+'\n'+sender.slice(sender.indexOf('function matrix'),sender.indexOf('function paint'))
const decoder='/* jsQR 1.4.0, Copyright 2017 Cozy.\n'+await read('node_modules/jsqr/LICENSE')+'*/\n'+min(await read('node_modules/jsqr/dist/jsQR.js'))
const scripts='<script id="generator">'+generator+'</script>\n<script id="decoder">'+decoder+'</script>\n<script>\n'+[await read('protocol.ts'),sender,await read('receiver.ts'),await read('polish.ts')].join('\n')+'\n</script>'
const awaitedCSS=await read('style.css'),rx=await read('receive.html')
const result=(await read('shell.html')).replace('STYLE',()=>awaitedCSS).replace('RECEIVER',()=>rx).replace('SCRIPTS',()=>scripts)
await Bun.write('index.html',result)
