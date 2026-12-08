const { app, BrowserWindow,ipcMain }=require('electron');
const os=require('node:os');
const path=require('node:path');
app.setPath('userData',path.resolve(__dirname,'../.cache/harness-user'));
app.setPath('sessionData',path.resolve(__dirname,'../.cache/harness-session'));
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');
app.whenReady().then(()=>{ipcMain.handle('resource-state',()=>({totalMemory:os.totalmem(),freeMemory:os.freemem()}));const w=new BrowserWindow({width:1480,height:940,show:false,webPreferences:{preload:path.join(__dirname,'resource-preload.cjs'),contextIsolation:true,nodeIntegration:false}});w.loadFile(path.resolve(process.env.STUDIO_HARNESS_HTML??path.join(__dirname,'../dist/index.html')),{query:{harness:'1'}});});
app.on('window-all-closed',()=>app.quit());
