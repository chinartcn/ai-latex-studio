import React, { useEffect, useRef, useState } from 'react';
import { deleteExtension, installExtension, listExtensions, putExtension } from '../api.js';
import { OreButton, OreDivider, OreTag } from './Ore.jsx';
import { X } from 'lucide-react';

/** 内联 HTML 无法走服务端注入，这里补上同样的 store 读取与页面 API */
function withExtBootstrap(extId, html) {
  const id = JSON.stringify(String(extId || ''));
  const script = `<script>(function(){var id=${id};window.__ORE_EXTENSION_ID__=id;`
    + 'var seq=0,pending={};'
    + 'function call(method,payload){return new Promise(function(resolve,reject){var rid="r"+(++seq);pending[rid]={resolve:resolve,reject:reject};'
    + 'try{parent.postMessage({__ore_ext:true,id:rid,extId:id,method:method,payload:payload||null},"*");}catch(e){delete pending[rid];reject(e);return;}'
    + 'setTimeout(function(){if(pending[rid]){delete pending[rid];reject(new Error("ore."+method+" 超时"));}},300000);});}'
    + 'window.addEventListener("message",function(e){var d=e.data;if(!d||d.__ore_ext_result!==true||!pending[d.id])return;'
    + 'var p=pending[d.id];delete pending[d.id];if(d.error)p.reject(new Error(d.error));else p.resolve(d.result);});'
    + 'window.ore={id:id,'
    + 'mathjs:window.math,nerdamer:window.nerdamer,'
    + 'requestAI:function(text,opts){var p=Object.assign({},opts||{});p.text=String(text||"");return call("requestAI",p);},'
    + 'openWindow:function(opts){return call("openWindow",opts||{});},'
    + 'pageAction:function(action,payload){return call("pageAction",{action:String(action||""),payload:payload==null?null:payload});},'
    + 'emit:function(action,payload){return call("emit",{action:String(action||""),payload:payload==null?null:payload});},'
    + 'getInfo:function(){return call("getInfo",null);},'
    + 'getStore:function(){return fetch("/api/extensions/"+encodeURIComponent(id)+"/store",{cache:"no-store"}).then(function(r){return r.json();});}};'
    + 'var msgHandlers=[],pushHandlers=[],notifyHandlers={};'
    + 'window.ore.log=function(message,opts){var o=opts||{};return fetch("/api/logs",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({message:String(message==null?"":message),level:o.level||"info",source:o.source||("ext:"+id),data:o.data})}).then(function(r){return r.json();}).then(function(j){return (j&&j.entry)||null;});};'
    + 'window.ore.log.write=window.ore.log;'
    + 'window.ore.log.read=function(opts){var o=opts||{};var q="limit="+encodeURIComponent(o.limit||50);if(o.level)q+="&level="+encodeURIComponent(o.level);if(o.source)q+="&source="+encodeURIComponent(o.source);if(o.since)q+="&since="+encodeURIComponent(o.since);return fetch("/api/logs?"+q,{cache:"no-store"}).then(function(r){return r.json();}).then(function(j){return (j&&j.logs)||[];});};'
    + 'window.ore.log.clear=function(){return fetch("/api/logs",{method:"DELETE"}).then(function(r){return r.json();}).then(function(j){return Boolean(j&&j.ok);});};'
    + 'window.ore.updateWidget=function(wid,patch){var p=Object.assign({},patch||{});p.widgetId=String(wid||"");return call("updateWidget",p);};'
    + 'window.ore.notify=function(opts){var o=Object.assign({},opts||{});var cb=o.onClick;delete o.onClick;if(typeof cb==="function"){var key="n"+Math.random().toString(36).slice(2);o.action=key;notifyHandlers[key]=cb;}return call("notify",o);};'
    + 'window.ore.postMessage=function(target,msg){return call("postMessage",{targetWidgetId:String(target||""),action:String((msg&&msg.action)||""),payload:msg?msg.payload:null});};'
    + 'window.ore.pickFile=function(opts){return call("pickFile",opts||{});};'
    + 'window.ore.clipboard={write:function(t){return call("clipboard.write",{text:String(t==null?"":t)});},read:function(){return call("clipboard.read",null).then(function(r){return (r&&r.text)||"";});}};'
    + 'window.ore.onMessage=function(fn){if(typeof fn==="function")msgHandlers.push(fn);return function(){msgHandlers=msgHandlers.filter(function(x){return x!==fn;});};};'
    + 'window.ore.onPush=function(fn){if(typeof fn==="function")pushHandlers.push(fn);return function(){pushHandlers=pushHandlers.filter(function(x){return x!==fn;});};};'
    + 'window.addEventListener("message",function(e){var d=e.data||{};'
    + 'if(d.__ore_widget_msg)msgHandlers.slice().forEach(function(fn){try{fn({from:d.fromWidgetId,action:d.action,payload:d.payload});}catch(err){}});'
    + 'if(d.__ore_widget_push)pushHandlers.slice().forEach(function(fn){try{fn(d.data,d.widget);}catch(err){}});'
    + 'if(d.__ore_notify_click&&d.key&&notifyHandlers[d.key]){try{notifyHandlers[d.key]();}catch(err){}delete notifyHandlers[d.key];}});'
    + 'function cvReq(m,u,b){return fetch(u,{method:m,headers:b?{"Content-Type":"application/json"}:undefined,body:b?JSON.stringify(b):undefined}).then(function(r){return r.json().catch(function(){return {};}).then(function(j){if(!r.ok)throw new Error((j&&j.error)||("HTTP "+r.status));return j;});});}'
    + 'window.ore.canvas={create:function(o){return cvReq("POST","/api/canvas",o||{});},draw:function(id,ops){return cvReq("POST","/api/canvas/"+encodeURIComponent(id)+"/draw",{ops:Array.isArray(ops)?ops:[ops]});},get:function(id){return cvReq("GET","/api/canvas/"+encodeURIComponent(id));},list:function(){return cvReq("GET","/api/canvas").then(function(r){return (r&&r.canvases)||[];});},remove:function(id){return cvReq("DELETE","/api/canvas/"+encodeURIComponent(id)).then(function(r){return Boolean(r&&r.ok);});},imageUrl:function(id,v){return "/api/canvas/"+encodeURIComponent(id)+"/image"+(v?"?v="+encodeURIComponent(v):"");}};'
    + 'window.oreExt=window.ore;'
    + 'function pull(){window.ore.getStore().then(function(d){var s=(d&&d.store!==undefined)?d.store:d;window.__ORE_EXT_STORE__=s;'
    + 'try{window.dispatchEvent(new CustomEvent("ore:store",{detail:s}));}catch(e){}}).catch(function(){});}'
    + 'pull();setInterval(pull,2000);})();</script>';
  return '<script src="/vendor/mathjs/math.js"></script>'
    + '<script src="/vendor/nerdamer/bundle.js"></script>'
    + '<script src="/vendor/chart/chart.umd.js"></script>'
    + '<script>window.mathjs=window.math;</script>'
    + script + String(html || '');
}

/** 扩展注入的界面：以沙箱 iframe 承载扩展页面或内联 HTML */
export function ExtensionSlot({ slot, items }) {
  const list = (Array.isArray(items) ? items : []).filter((u) => u.slot === slot);
  if (!list.length) return null;
  return (
    <>
      {list.map((u) => (
        <iframe
          key={`${u.slot}-${u.index}-${u.title}`}
          className={`ext-slot ext-slot-${slot.replace('.', '-')}`}
          title={u.title || '扩展界面'}
          sandbox="allow-scripts allow-forms allow-same-origin allow-downloads"
          src={u.url || undefined}
          srcDoc={u.url ? undefined : withExtBootstrap(u.extId, u.html)}
          style={{ height: `${u.height || 220}px`, width: `${u.width || 280}px` }}
        />
      ))}
    </>
  );
}

export function ExtensionsModal({ open, onClose, toast, onChanged }) {
  const [items, setItems] = useState([]);
  const [busy, setBusy] = useState('');
  const fileRef = useRef(null);

  const load = async () => {
    try {
      setItems(await listExtensions());
    } catch (e) {
      toast(e.message || '读取扩展失败');
    }
  };

  useEffect(() => {
    if (!open) return;
    load();
  }, [open]);

  const toggle = async (ext) => {
    setBusy(ext.id);
    try {
      await putExtension(ext.id, !ext.enabled);
      await load();
      onChanged?.();
    } catch (e) {
      toast(e.message || '操作失败');
    } finally {
      setBusy('');
    }
  };

  const remove = async (ext) => {
    if (!window.confirm(`删除扩展「${ext.name}」？此操作不可恢复。`)) return;
    setBusy(ext.id);
    try {
      await deleteExtension(ext.id);
      await load();
      onChanged?.();
    } catch (e) {
      toast(e.message || '删除失败');
    } finally {
      setBusy('');
    }
  };

  const onImport = async (files) => {
    const file = files?.[0];
    if (!file) return;
    setBusy('import');
    try {
      const data = await new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1] || '');
        r.onerror = reject;
        r.readAsDataURL(file);
      });
      const res = await installExtension(data);
      toast(`已安装扩展 ${res.id}`);
      await load();
      onChanged?.();
    } catch (e) {
      toast(e.message || '导入失败');
    } finally {
      setBusy('');
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <>
      <div className={`mask ${open ? '' : 'hidden'}`} onClick={onClose} />
      <section className={`modal ${open ? '' : 'hidden'}`} aria-hidden={!open}>
        <div className="drawer-head">
          <div>
            <div className="panel-kicker">EXTENSIONS · HOOKS & UI</div>
            <h2>扩展管理</h2>
          </div>
          <div className="row-gap">
            <OreButton color="secondary" onClick={() => fileRef.current?.click()} disabled={busy === 'import'}>
              {busy === 'import' ? '导入中…' : '导入 zip'}
            </OreButton>
            <OreButton color="secondary" onClick={onClose}><X size={16} /></OreButton>
          </div>
        </div>
        <input ref={fileRef} type="file" accept=".zip" hidden onChange={(e) => onImport(e.target.files)} />
        <div className="ext-list">
          <p className="hint">
            扩展可订阅观察性钩子（<code>chat:start</code>、<code>tool:after</code>、<code>chat:done</code> 等），
            也可声明 UI 注入槽位（<code>topbar.actions</code>、<code>sidebar.tools</code>、<code>chat.belowComposer</code>）。
            也可以直接让 AI 编写和安装扩展。
          </p>
          <OreDivider />
          {items.length === 0 && <div className="ext-empty">还没有安装扩展。可以让 AI 写一个，或导入 zip。</div>}
          {items.map((ext) => (
            <div className="ext-row" key={ext.id}>
              <div className="ext-main">
                <div className="ext-title">
                  <span>{ext.name}</span>
                  <OreTag variant={ext.enabled ? 'informative' : 'default'} outlined>
                    {ext.enabled ? (ext.loaded ? '已启用' : '未加载') : '已停用'}
                  </OreTag>
                  <span className="ext-ver">v{ext.version}</span>
                </div>
                <div className="ext-id">{ext.id}</div>
                {ext.description && <div className="ext-desc">{ext.description}</div>}
                {ext.error && <div className="ext-error">{ext.error}</div>}
                {ext.ui.length > 0 && (
                  <div className="ext-slots">UI: {ext.ui.map((u) => u.slot).join(' · ')}</div>
                )}
              </div>
              <div className="ext-actions">
                <OreButton color="secondary" onClick={() => toggle(ext)} disabled={busy === ext.id}>
                  {ext.enabled ? '停用' : '启用'}
                </OreButton>
                <OreButton color="secondary"
                           onClick={() => window.open(`/api/extensions/${encodeURIComponent(ext.id)}/export`, '_blank')}>
                  导出
                </OreButton>
                <OreButton color="secondary" onClick={() => remove(ext)} disabled={busy === ext.id}>删除</OreButton>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
