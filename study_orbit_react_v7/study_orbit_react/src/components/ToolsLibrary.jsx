import FilePicker from "./FilePicker.jsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, Search, ExternalLink, Pencil, Trash2, ArrowLeft, ArrowRight, X, Globe, Link, LoaderCircle } from "lucide-react";
import { uid } from "../lib/planner.js";
import { toolUrl, reorderTool, validToolImage } from "../lib/tools.js";
import { api } from "../lib/api.js";
import { useDialog } from "../hooks/useDialog.js";

function Preview({ tool }) {
  const [failed, setFailed] = useState(0);
  useEffect(()=>setFailed(0),[tool.image,tool.icon]);
  const source = failed === 0 && tool.image ? tool.image : failed < 2 && tool.icon ? tool.icon : "";
  return <div className={`tool-preview ${source && failed === 0 && tool.image ? "has-image" : "is-icon"}`}>{source ? <img key={`${source}:${failed}`} src={source} alt="" loading="lazy" referrerPolicy="no-referrer" onError={()=>setFailed(failed===0 && tool.image ? 1 : 2)} /> : <span className="tool-monogram" aria-hidden="true">{new URL(tool.url).hostname.replace(/^www\./,'').slice(0,1).toUpperCase()}</span>}<ExternalLink className="tool-launch" size={17} /></div>;
}
function ToolEditor({ initial, categories, onSave, onClose }) {
  const [draft,setDraft]=useState(initial || {url:'',title:'',category:'',image:'',icon:''});
  const [fetching,setFetching]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
  const imageEdited=useRef(false);
  const [uploading,setUploading]=useState(false);
  const [lookupVersion,setLookupVersion]=useState(0);
  const titleEdited=useRef(Boolean(initial?.title)), generation=useRef(0),dialog=useRef(null);
  useDialog(dialog,onClose);
  useEffect(()=>{
    const request=++generation.current;
    setFetching(false);setNotice('');
    if(!draft.url.trim() || (draft.url===initial?.url && lookupVersion===0))return;
    let url;try{url=toolUrl(draft.url);}catch{return;}
    const timer=setTimeout(async()=>{
      setFetching(true);
      try{const metadata=await api.toolMetadata(url);if(request!==generation.current)return;setDraft(current=>({...current,title:titleEdited.current ? current.title : metadata.title,image:imageEdited.current ? current.image : metadata.image || '',icon:metadata.icon || ''}));setNotice(metadata.image ? 'Website details found. You can replace the cover below.' : 'No cover image was supplied by this site. Paste an image URL or upload your own below.');}
      catch(failure){if(request===generation.current)setNotice(`${failure.message} You can enter a name and save without a preview.`);}
      finally{if(request===generation.current)setFetching(false);}
    },500);
    return()=>{clearTimeout(timer);generation.current++;};
  },[draft.url,initial?.url,lookupVersion]);
  const submit=e=>{e.preventDefault();try{const url=toolUrl(draft.url);if(!draft.title.trim())throw new Error('Enter a tool name.');const image=draft.image && !draft.image.startsWith('data:') ? toolUrl(draft.image) : draft.image; if(!validToolImage(image))throw new Error('Choose a valid image URL or a smaller image.');onSave({...draft,id:initial?.id || uid(),url,image,title:draft.title.trim(),category:draft.category.trim()});onClose();}catch(failure){setError(failure.message);}};
  return <div className="dialog-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><section ref={dialog} className="dialog tool-editor" role="dialog" aria-modal="true" aria-labelledby="toolEditorTitle"><div className="dialog-top"><span className="dialog-caption"><Link size={16}/> YOUR WORK TOOLKIT</span><button className="close-button" aria-label="Close tool editor" onClick={onClose}><X size={18}/></button></div><h2 id="toolEditorTitle">{initial ? 'Edit tool' : 'Add a tool'}</h2><p className="card-desc">Paste a link. We’ll look for its title and cover image.</p><form onSubmit={submit}><label>Website URL<input autoFocus type="text" required maxLength={4096} placeholder="https://example.com" value={draft.url} onChange={e=>{titleEdited.current=false;imageEdited.current=false;setDraft({...draft,url:e.target.value,image:'',icon:''});setError('')}}/></label><p className="tool-preview-status" role="status">{fetching ? <><LoaderCircle size={14}/> Looking up the website…</> : notice || (initial ? 'Saved website details. You can add or replace its preview below.' : 'Paste a URL to look up website details, or add your own preview below.')}</p><button type="button" className="text-button" disabled={fetching || !draft.url.trim()} onClick={()=>setLookupVersion(v=>v+1)}>Retry website lookup</button><label>Tool name<input required maxLength={150} value={draft.title} placeholder="Give this tool a name" onChange={e=>{titleEdited.current=true;setDraft({...draft,title:e.target.value})}}/></label><label>Category <span>(optional)</span><input list="toolCategories" maxLength={50} value={draft.category} placeholder="Design, Dev, Admin…" onChange={e=>setDraft({...draft,category:e.target.value})}/></label><datalist id="toolCategories">{categories.map(c=><option value={c} key={c}/>)}</datalist><label>Preview image URL<input aria-label="Preview image URL" value={draft.image?.startsWith('data:') ? '' : draft.image || ''} placeholder="https://example.com/cover.png" onChange={e=>{imageEdited.current=true;setDraft({...draft,image:e.target.value})}}/></label><FilePicker label="Upload preview image" disabled={uploading} accept="image/png,image/jpeg,image/webp" hint="PNG, JPG or WebP up to 1 MB. Saved locally as a small cover." onChange={async e=>{
 const file=e.target.files?.[0];e.target.value='';if(!file)return;
 imageEdited.current=true;setUploading(true);
 try{
  if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>1024*1024)throw new Error('Choose a PNG, JPG or WebP image up to 1 MB.');
  const bitmap=await createImageBitmap(file);const scale=Math.min(1,800/Math.max(bitmap.width,bitmap.height));const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();const image=canvas.toDataURL('image/webp',0.8);if(!validToolImage(image))throw new Error('This image is too large. Try a simpler or smaller cover.');setDraft(current=>({...current,image}));setError('');setNotice('Your uploaded preview will be saved with this tool.');
 }catch(failure){setError(failure.message || 'Could not read this image.');}finally{setUploading(false);}
}}/>{draft.image && <div className="tool-editor-cover"><Preview tool={{...draft,url:'https://example.invalid/'}}/><button type="button" className="text-button" onClick={()=>{imageEdited.current=true;setDraft({...draft,image:''})}}>Remove cover image</button></div>}{error && <p role="alert" className="form-error">{error}</p>}<div className="dialog-bottom"><button type="button" className="secondary-button" onClick={onClose}>Cancel</button><button className="primary-button" type="submit" disabled={uploading}>{initial ? 'Save changes' : 'Add tool'}</button></div></form></section></div>;
}
export default function ToolsLibrary({tools,onChange}) {
  const [search,setSearch]=useState(''),[category,setCategory]=useState('All'),[editor,setEditor]=useState(null);
  const categories=useMemo(()=>[...new Set(['Design','Dev','Admin',...tools.map(t=>t.category).filter(Boolean)])].sort(),[tools]);
  const visible=tools.filter(t=>(category==='All'||t.category===category)&&`${t.title} ${t.url} ${t.category}`.toLowerCase().includes(search.toLowerCase()));
  const save=tool=>onChange(tools.some(t=>t.id===tool.id)?tools.map(t=>t.id===tool.id?tool:t):[...tools,tool]);
  return <section className="tools-library" aria-label="Saved tools">
    <div className="tools-heading"><button className="primary-button" onClick={()=>setEditor({})}><Plus size={17}/> Add tool</button></div>
    {tools.length > 0 && <><div className="tools-toolbar"><label className="tools-search"><Search size={18}/><input aria-label="Search tools" type="search" placeholder="Find a tool, website or category…" value={search} onChange={e=>setSearch(e.target.value)}/></label><span>{visible.length} of {tools.length} tools</span></div><div className="tool-categories" role="group" aria-label="Tool categories">{['All',...categories].map(c=><button key={c} aria-pressed={category===c} className={category===c?'active':''} onClick={()=>setCategory(c)}>{c}</button>)}</div></>}
    {!tools.length ? <p className="card-desc">Add a website or study tool.</p> : !visible.length ? <div className="panel tools-empty"><Search size={28}/><h2>No tools found</h2><button className="text-button" onClick={()=>{setSearch('');setCategory('All')}}>Clear search and filters</button></div> : <div className="tools-grid">{visible.map(tool=>{const index=tools.indexOf(tool);return <article className="tool-card panel" key={tool.id}><a className="tool-card-link" href={tool.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${tool.title} in a new tab`}><Preview tool={tool}/><div className="tool-card-copy"><div className="tool-card-title"><h3>{tool.title}</h3>{tool.category && <span>{tool.category}</span>}</div><p><Globe size={12}/>{new URL(tool.url).hostname.replace(/^www\./,'')}</p></div></a><div className="tool-card-actions"><button className="icon-button tiny" aria-label={`Move ${tool.title} earlier`} disabled={index===0} onClick={()=>onChange(reorderTool(tools,tool.id,-1))}><ArrowLeft size={14}/></button><button className="icon-button tiny" aria-label={`Move ${tool.title} later`} disabled={index===tools.length-1} onClick={()=>onChange(reorderTool(tools,tool.id,1))}><ArrowRight size={14}/></button><button className="icon-button tiny" aria-label={`Edit ${tool.title}`} onClick={()=>setEditor(tool)}><Pencil size={14}/></button><button className="icon-button tiny" aria-label={`Delete ${tool.title}`} onClick={()=>{if(window.confirm(`Remove “${tool.title}” from your Tools Library?`))onChange(tools.filter(t=>t.id!==tool.id))}}><Trash2 size={14}/></button></div></article>})}</div>}{editor && <ToolEditor initial={editor.id ? editor : null} categories={categories} onSave={save} onClose={()=>setEditor(null)}/>}</section>;
}
