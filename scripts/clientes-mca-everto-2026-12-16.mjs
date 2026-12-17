// Ayudas 2026-12-15/16 (Everto Prado): DIVISADERO HOMES LLC (6782, PHR) y TORRE FUERTE GROUP LLC (empresa de 2599, WES)
// también en RDZ McAllen (MCA) a su nombre. Mismo patrón que scripts/ayudas-y-tiendas-2026-12-15.mjs: otra fila en
// erp.customers con el MISMO company_id. No contesta ayudas ni toca las filas existentes. Respaldo JSON antes de escribir.
import { createClient } from '@supabase/supabase-js'; import fs from 'fs';
const s=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL,process.env.SUPABASE_SERVICE_ROLE_KEY); const e=s.schema('erp');
const ADMIN='acf43ad5-a937-419b-980c-ef57d45b67c6', EVERTO='ac93cacb-fd4a-4a63-8edf-d6234f513de7';
const {data:base,error:e1}=await e.from('customers').select('*').in('id',[6782,2599]); if(e1)throw e1;
const {data:her,error:e2}=await e.from('customers').select('*').in('company_id',base.map(b=>b.company_id)); if(e2)throw e2;
const {data:porNombre}=await e.from('customers').select('id,store,account,company_id').or('account.ilike.%TORRE FUERTE%,account.ilike.%DIVISADERO%');
const f='C:/CLAUDE/DELIVERIES APP/respaldos/clientes-mca-everto-'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
fs.writeFileSync(f,JSON.stringify({customers:her,por_nombre:porNombre},null,1)); console.log('respaldo',f);
console.log('por nombre',JSON.stringify(porNombre));
const crea=async(b,fila)=>{ const ya=her.find(x=>x.company_id===b.company_id&&x.store==='MCA'&&!x.archived_at);
  if(ya){ console.log('ya tenía MCA',b.id,ya.id); return; }
  const {data,error}=await e.from('customers').insert(fila).select('id,store,account,company_id,rep_id').single();
  if(error){ console.log('FALLO',b.id,error.message); return; } console.log('creada',JSON.stringify(data)); };
const div=base.find(x=>x.id===6782); { const {id,created_at,updated_at,imported_at,...resto}=div;
  await crea(div,{...resto,store:'MCA',rep_id:EVERTO,rep_store:'EP',created_by:ADMIN,updated_by:ADMIN}); }
const tf=base.find(x=>x.id===2599);
// Fila limpia: solo la empresa y el nombre que pidió; no hereda vendedor QB, historial ni estados de Weslaco.
await crea(tf,{company_id:tf.company_id,store:'MCA',account:'TORRE FUERTE GROUP LLC',rep_id:EVERTO,rep_store:'EP',contacts:[],socials:{},created_by:ADMIN,updated_by:ADMIN});
