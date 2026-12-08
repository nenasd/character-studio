export function installSidebar() {
  const layout=document.querySelector('.layout'),sidebar=layout.querySelector('aside'),viewport=document.getElementById('viewport');
  sidebar.id='character-sidebar';
  const separator=document.createElement('div');separator.id='sidebar-resize';separator.tabIndex=0;
  separator.setAttribute('role','separator');separator.setAttribute('aria-orientation','vertical');separator.setAttribute('aria-controls',sidebar.id);separator.setAttribute('aria-label','왼쪽 패널 너비 조절');separator.title='드래그하여 폭 조절 · 더블클릭으로 초기화';
  layout.insertBefore(separator,viewport);
  const storageKey='character-studio.left-panel-width';let preferred=260,dragging=false;
  try{const saved=Number(localStorage.getItem(storageKey));if(Number.isFinite(saved)&&saved>=200)preferred=saved;}catch{}
  const limits=()=>({min:200,max:Math.max(200,Math.min(640,layout.clientWidth-295-300))});
  function apply(value,persist=false){const {min,max}=limits(),width=Math.round(Math.max(min,Math.min(max,value)));layout.style.setProperty('--left-panel-width',width+'px');separator.setAttribute('aria-valuemin',min);separator.setAttribute('aria-valuemax',max);separator.setAttribute('aria-valuenow',width);separator.setAttribute('aria-valuetext',width+'픽셀');if(persist){preferred=width;try{localStorage.setItem(storageKey,String(width));}catch{}}}
  separator.addEventListener('pointerdown',event=>{if(event.button!==0)return;dragging=true;separator.setPointerCapture(event.pointerId);layout.classList.add('sidebar-resizing');separator.focus();event.preventDefault();});
  separator.addEventListener('pointermove',event=>{if(dragging)apply(event.clientX-layout.getBoundingClientRect().left,true);});
  function finish(){dragging=false;layout.classList.remove('sidebar-resizing');}
  separator.addEventListener('pointerup',finish);separator.addEventListener('pointercancel',finish);separator.addEventListener('lostpointercapture',finish);
  separator.addEventListener('dblclick',()=>apply(260,true));
  separator.addEventListener('keydown',event=>{const step=event.shiftKey?40:10,current=Number(separator.getAttribute('aria-valuenow'));if(event.key==='ArrowLeft')apply(current-step,true);else if(event.key==='ArrowRight')apply(current+step,true);else if(event.key==='Home')apply(260,true);else return;event.preventDefault();});
  window.addEventListener('resize',()=>apply(preferred));apply(preferred);
}
