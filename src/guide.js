import guide from '../AI_GUIDE.md?raw';
export function installGuide() {
  const button=document.createElement('button');button.id='guide';button.textContent='AI·사용 가이드';document.querySelector('header .row').prepend(button);
  const dialog=document.createElement('dialog');dialog.id='guide-dialog';
  const header=document.createElement('div');header.className='library-header';
  const title=document.createElement('strong');title.textContent='AI_GUIDE.md · 추출 / 뷰어 안내';
  const close=document.createElement('button');close.textContent='닫기';close.onclick=()=>dialog.close();header.append(title,close);
  const content=document.createElement('pre');content.textContent=guide;dialog.append(header,content);document.body.append(dialog);button.onclick=()=>dialog.showModal();
}
