"use strict";
// Puente de la BARRA de pestañas (1.7.0). Solo lo carga la barra (un fichero local), nunca una página del hub:
// las pestañas del hub siguen sin preload, igual que siempre.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("pestanas", {
  alCambiar: (fn) => ipcRenderer.on("pestanas:estado", (_e, estado) => fn(estado)),
  accion: (a) => ipcRenderer.send("pestanas:accion", a),
});
