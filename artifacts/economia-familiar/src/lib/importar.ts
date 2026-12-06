import * as XLSX from 'xlsx';
import { nuevoId, type Ambito, type Categoria, type DatosUsuario, type Movimiento, type Tipo } from './model';

export interface FilaImportada {
  linea: number; fecha: string; tipo: Tipo; importe: number; categoria: string; nota: string;
  origen: Movimiento['origen']; ambito: string; efectivo?: boolean;
}
export interface FilaErronea { linea: number; motivo: string }
export interface Lectura { filas: FilaImportada[]; errores: FilaErronea[] }

const norm=(v:string)=>v.trim().toLocaleLowerCase('es');
const sinTildes=(v:string)=>norm(v).normalize('NFD').replace(/[̀-ͯ]/g,'');

function parseCSV(texto:string):string[][]{
  const filas:string[][]=[];let fila:string[]=[],campo='',comillas=false;
  const t=texto.replace(/^﻿/,'');
  for(let i=0;i<t.length;i++){
    const c=t[i];
    if(comillas){
      if(c!=='"')campo+=c;
      else if(t[i+1]==='"'){campo+='"';i++;}
      else comillas=false;
    }else if(c==='"'&&campo==='')comillas=true;
    else if(c===';'){fila.push(campo);campo='';}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;fila.push(campo);filas.push(fila);fila=[];campo='';}
    else campo+=c;
  }
  if(comillas)throw new Error('El CSV tiene unas comillas sin cerrar.');
  if(campo!==''||fila.length){fila.push(campo);filas.push(fila);}
  return filas;
}

function leerFecha(v:unknown):string|null{
  let y:number,m:number,d:number;
  if(typeof v==='number'){
    const p=XLSX.SSF.parse_date_code(v);if(!p)return null;
    ({y,m,d}=p);
  }else{
    const s=String(v??'').trim();
    const iso=/^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s),es=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    if(iso)[y,m,d]=[+iso[1],+iso[2],+iso[3]];
    else if(es)[y,m,d]=[+es[3],+es[2],+es[1]];
    else return null;
  }
  const f=new Date(Date.UTC(y,m-1,d));
  if(y<1900||y>9999||f.getUTCFullYear()!==y||f.getUTCMonth()!==m-1||f.getUTCDate()!==d)return null;
  return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
}

function leerImporte(v:unknown):number|null{
  let n:number;
  if(typeof v==='number')n=v;
  else{
    const s=String(v??'').replace(/[\s€]/g,'');
    if(/^\d+([.,]\d{1,2})?$/.test(s))n=Number(s.replace(',','.'));
    else if(/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s))n=Number(s.replace(/\./g,'').replace(',','.'));
    else return null;
  }
  if(!Number.isFinite(n)||n<=0||Math.abs(n*100-Math.round(n*100))>1e-6)return null;
  return Math.round(n*100)/100;
}

export function interpretarFilas(tabla:unknown[][]):Lectura{
  const cabecera=(tabla[0]||[]).map(v=>sinTildes(String(v??'')));
  const faltan=['fecha','tipo','importe','categoria'].filter(c=>!cabecera.includes(c));
  if(faltan.length)throw new Error(`Faltan columnas en el archivo: ${faltan.join(', ')}.`);
  const filas:FilaImportada[]=[],errores:FilaErronea[]=[];
  tabla.slice(1).forEach((fila,i)=>{
    if(fila.every(v=>String(v??'').trim()===''))return;
    const linea=i+2;
    const valor=(c:string)=>{const p=cabecera.indexOf(c);return p<0?'':fila[p]??'';};
    const texto=(c:string)=>String(valor(c)).trim();
    const fecha=leerFecha(valor('fecha')),importe=leerImporte(valor('importe'));
    const tipo=norm(texto('tipo')),origen=norm(texto('origen'))||'manual',moneda=texto('moneda').toUpperCase();
    const motivo=!fecha?'fecha no válida'
      :tipo!=='gasto'&&tipo!=='ingreso'?'tipo debe ser gasto o ingreso'
      :importe===null?'importe no válido'
      :moneda&&moneda!=='EUR'?'solo se admite EUR'
      :origen!=='manual'&&origen!=='recurrente'?'origen no válido'
      :tipo==='gasto'&&!texto('categoria')?'un gasto necesita categoría':'';
    if(motivo){errores.push({linea,motivo});return;}
    filas.push({linea,fecha:fecha!,tipo:tipo as Tipo,importe:importe!,categoria:texto('categoria'),nota:texto('nota'),origen:origen as Movimiento['origen'],ambito:texto('ambito'),efectivo:['si','sí','true','1','x'].includes(norm(texto('efectivo')))||undefined});
  });
  return {filas,errores};
}

export function leerCSV(texto:string):Lectura{ return interpretarFilas(parseCSV(texto)); }

export function leerXLSX(bytes:ArrayBuffer):Lectura{
  const libro=XLSX.read(bytes,{type:'array'});
  const hoja=libro.Sheets['Movimientos']||libro.Sheets[libro.SheetNames[0]];
  return interpretarFilas(XLSX.utils.sheet_to_json<unknown[]>(hoja,{header:1,raw:true,defval:'',blankrows:true}));
}

export async function leerMovimientos(file:File):Promise<Lectura>{
  const nombre=file.name.toLowerCase();
  if(!nombre.endsWith('.csv')&&!nombre.endsWith('.xlsx'))throw new Error('Elige un archivo CSV o XLSX.');
  const bytes=await file.arrayBuffer();
  if(nombre.endsWith('.xlsx'))return leerXLSX(bytes);
  let texto:string;
  // Excel en español puede guardar el CSV en Windows-1252.
  try{texto=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{texto=new TextDecoder('windows-1252').decode(bytes);}
  return leerCSV(texto);
}

/** Cada movimiento existente solo puede explicar una fila repetida del archivo. */
export function marcarDuplicados(data:DatosUsuario,filas:FilaImportada[]){
  const cats=new Map(data.categorias.map(c=>[c.id,c.nombre]));
  const clave=(fecha:string,tipo:string,importe:number,categoria:string,nota:string)=>JSON.stringify([fecha,tipo,importe.toFixed(2),norm(categoria),nota.trim()]);
  const existentes=new Map<string,number>();
  data.movimientos.forEach(m=>{const k=clave(m.fecha,m.tipo,m.importe,cats.get(m.categoriaId||'')||'',m.nota||'');existentes.set(k,(existentes.get(k)||0)+1);});
  return filas.map(f=>{const k=clave(f.fecha,f.tipo,f.importe,f.categoria,f.nota),n=existentes.get(k)||0;if(n)existentes.set(k,n-1);return {...f,duplicada:n>0};});
}

/** Solo añade: categorías y ámbitos que faltan, y movimientos nuevos. */
export function agregarMovimientos(data:DatosUsuario,filas:FilaImportada[]):DatosUsuario{
  const categorias:Categoria[]=[...data.categorias],ambitos:Ambito[]=[...data.ambitos],ahora=new Date().toISOString();
  const nuevos=filas.map((f):Movimiento=>{
    let categoriaId:string|undefined,ambitoId:string|undefined;
    if(f.categoria){
      let c=categorias.find(x=>norm(x.nombre)===norm(f.categoria)&&(x.tipo===f.tipo||x.tipo==='ambos'));
      if(!c){c={id:nuevoId(),nombre:f.categoria,icono:'◉',color:'#82958a',tipo:f.tipo};categorias.push(c);}
      categoriaId=c.id;
    }
    if(f.ambito){
      let a=ambitos.find(x=>norm(x.nombre)===norm(f.ambito));
      if(!a){a={id:nuevoId(),nombre:f.ambito,archivado:false};ambitos.push(a);}
      ambitoId=a.id;
    }
    return {id:nuevoId(),tipo:f.tipo,importe:f.importe,fecha:f.fecha,categoriaId,ambitoId,nota:f.nota||undefined,origen:f.origen,efectivo:f.efectivo||undefined,createdAt:ahora,updatedAt:ahora};
  });
  return {...data,categorias,ambitos,movimientos:[...nuevos,...data.movimientos]};
}
