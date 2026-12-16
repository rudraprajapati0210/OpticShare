/* Inline line icons and decorative scan tile */
const icons={
  aperture:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M14.5 2.4 8 14M21.5 9h-13M19 19 12.5 8M9.5 21.6 16 10M2.5 15h13M5 5l6.5 11',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2.3c-1.4.9-2 1.3-2 2.7M12 17h.01',
  up:'M12 16V3m-6 6 6-6 6 6M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  down:'M12 3v13m-6-6 6 6 6-6M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  arrow:'M5 12h14m-6-6 6 6-6 6',
  shield:'M12 2 4 5v6q0 7 8 11 8-4 8-11V5ZM8.5 12l2.5 2.5 4.5-5'
}
for(const i of document.querySelectorAll('[data-icon]')){
  i.innerHTML='<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.9" fill="none" stroke-linejoin="round" stroke-linecap="round"><path d="'+icons[i.dataset.icon]+'"/></svg>'
}
const pattern=matrix('OpticShare','L')
$('glyph').innerHTML=Array.from(pattern,(v,i)=>v?'<rect x="'+i%21+'" y="'+Math.floor(i/21)+'" width="1.04" height="1.04" rx=".14"/>':'').join('')
