"use strict";
// Puente del selector y del aviso flotante de compartir pantalla. Solo lo cargan esos dos ficheros locales, nunca una página del hub.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pantalla", {
  alDatos: (fn) => ipcRenderer.on("pantalla:datos", (_e, d) => fn(d)),
  alAviso: (fn) => ipcRenderer.on("pantalla:aviso", (_e, a) => fn(a)),
  elige: (id) => ipcRenderer.send("pantalla:elige", id),
  para: () => ipcRenderer.send("pantalla:para"),
});
