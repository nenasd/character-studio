const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('desktop',{resourceState:()=>ipcRenderer.invoke('resource-state')});
