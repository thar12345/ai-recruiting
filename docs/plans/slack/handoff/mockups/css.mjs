// Product tokens lifted from apps/web/src/app/globals.css (light :root and .dark),
// the shadcn primitives under apps/web/src/components/ui, and the named type roles
// in docs/TYPOGRAPHY.md. No colour literal here is invented.
export const CSS = `
:root{
  --background:#faf9f7; --foreground:#1c1917;
  --card:#ffffff; --card-foreground:#1c1917;
  --popover:#ffffff; --popover-foreground:#1c1917;
  --primary:#96693f; --primary-hover:#85592f; --primary-foreground:#ffffff;
  --secondary:#f3f1ec; --secondary-foreground:#1c1917;
  --muted:#f3f1ec; --muted-foreground:#686158;
  --accent:#f0e6d9; --accent-foreground:#7d5633;
  --destructive:#a03830;
  --success:#2f6338; --warning:#82550c; --info:#3b638f;
  --border:#e8e4dd; --input:#d8d3ca; --ring:#96693f;
  --sidebar:#211d18; --sidebar-foreground:#cfc7ba; --sidebar-primary:#96693f;
  --sidebar-accent:#383026; --sidebar-accent-foreground:#ffffff; --sidebar-border:#383026;
  --radius:0.625rem;
  --t-display:1.875rem; --t-page:1.125rem; --t-overlay:1rem; --t-section:0.875rem;
  --t-body:0.8125rem; --t-control:0.78125rem; --t-card:0.78125rem;
  --t-label:0.71875rem; --t-caption:0.6875rem; --t-table:0.65625rem;
  --canvas-ink:#1c1917; --canvas-mut:#686158; --canvas-line:#e8e4dd; --canvas-bg:#f3f1ec;
}
.dark{
  --background:#171411; --foreground:#f5f1eb;
  --card:#211d18; --card-foreground:#f5f1eb;
  --popover:#2c2620; --popover-foreground:#f5f1eb;
  --primary:#c28b59; --primary-hover:#e8b98a; --primary-foreground:#171411;
  --secondary:#383026; --secondary-foreground:#f5f1eb;
  --muted:#2c2620; --muted-foreground:#b8afa3;
  --accent:#4a3b2d; --accent-foreground:#f5f1eb;
  --destructive:#df8a82;
  --success:#8bc991; --warning:#e2b75f; --info:#8fb5e5;
  --border:#403931; --input:#4b4238; --ring:#c28b59;
  --sidebar:#100e0c; --sidebar-foreground:#e8e2d8; --sidebar-primary:#c28b59;
  --sidebar-accent:#383026; --sidebar-accent-foreground:#ffffff; --sidebar-border:#383026;
  --canvas-ink:#f5f1eb; --canvas-mut:#b8afa3; --canvas-line:#403931; --canvas-bg:#2c2620;
}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;background:transparent}
.ab{font-family:"Instrument Sans","Instrument Sans Variable",ui-sans-serif,system-ui,sans-serif;
  color:var(--canvas-ink);background:var(--card);display:flex;flex-direction:column;
  -webkit-font-smoothing:antialiased;width:100%;height:100%;overflow:hidden}

/* ---- canvas chrome (not product UI) ---- */
.strip{flex:none;display:flex;align-items:center;gap:8px;height:36px;padding:0 12px;
  border-bottom:1px solid var(--canvas-line);background:var(--canvas-bg);color:var(--canvas-mut);
  font-size:11px;line-height:1.2;letter-spacing:.01em}
.strip .tsid{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:500;
  color:var(--canvas-ink);background:var(--card);border:1px solid var(--canvas-line);
  border-radius:999px;padding:2px 8px}
.strip .ttl{color:var(--canvas-ink);font-weight:600}
.strip .meta{margin-left:auto;text-align:right}

/* ---- app shell ---- */
.app{flex:1;min-height:0;display:flex;background:var(--background);color:var(--foreground);
  font-size:var(--t-body);line-height:1.45}
.sb{flex:none;width:11.75rem;background:var(--sidebar);color:var(--sidebar-foreground);
  display:flex;flex-direction:column}
.sb-head{padding:.75rem .75rem .5rem}
.sb-brand{height:2.25rem;display:flex;align-items:center;gap:.5rem;padding:0 .5rem;border-radius:.5rem;
  font-weight:600;color:var(--sidebar-accent-foreground);font-size:var(--t-body)}
.sb-brand img{width:1.5rem;height:1.5rem;object-fit:contain}
.sb-group{padding:.5rem;display:flex;flex-direction:column}
.sb-item{position:relative;height:2rem;display:flex;align-items:center;gap:.5rem;padding:.5rem;
  border-radius:.375rem;font-size:var(--t-control);font-weight:500;color:var(--sidebar-foreground)}
.sb-item.on{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground);font-weight:600}
.sb-item svg{width:1rem;height:1rem;flex:none}
.sb-badge{position:absolute;right:.25rem;top:.375rem;height:1.25rem;min-width:1.25rem;padding:0 .375rem;
  border-radius:.375rem;background:var(--primary);color:var(--primary-foreground);
  font-size:var(--t-caption);font-weight:600;display:flex;align-items:center;justify-content:center;
  font-variant-numeric:tabular-nums}
.sb-foot{margin-top:auto;padding:.5rem}
.sb-user{height:3rem;display:flex;align-items:center;gap:.5rem;padding:.5rem;border-radius:.375rem;
  font-size:var(--t-control);font-weight:500}
.avatar{width:1.5rem;height:1.5rem;border-radius:999px;background:var(--muted);color:var(--muted-foreground);
  display:flex;align-items:center;justify-content:center;font-size:var(--t-caption);font-weight:600;flex:none}
.avatar.lg{width:2rem;height:2rem;font-size:var(--t-body)}
.sb-user .avatar{background:var(--sidebar-accent);color:var(--sidebar-accent-foreground)}
.topbar{flex:none;min-height:3rem;display:flex;align-items:center;gap:.5rem;border-bottom:1px solid var(--border);
  background:var(--card);padding:0 .75rem;font-weight:600}
.topbar img{width:1.25rem;height:1.25rem;object-fit:contain}
.main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}

/* ---- page frame ---- */
.pagehead{flex:none;min-height:3.5rem;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;
  gap:.75rem;border-bottom:1px solid var(--border);background:var(--card);padding:.75rem 1.5rem}
.pagehead h1{margin:0;font-size:var(--t-page);line-height:1.3;font-weight:700;letter-spacing:-.01em}
.pagehead p{margin:.125rem 0 0;font-size:var(--t-body);color:var(--muted-foreground)}
.tabsbar{flex:none;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.75rem 1rem;
  border-bottom:1px solid var(--border);background:var(--card);padding:.5rem 1.5rem .625rem}
.tabs{display:flex;align-items:center;gap:.25rem}
.tab{position:relative;height:1.75rem;display:inline-flex;align-items:center;padding:.125rem .375rem;
  border-radius:.375rem;font-size:var(--t-control);font-weight:600;color:var(--muted-foreground);white-space:nowrap}
.tab.on{color:var(--foreground)}
.tab.on::after{content:"";position:absolute;left:0;right:0;bottom:-.3125rem;height:2px;background:var(--foreground)}
.tabs-sep{width:1px;height:1.25rem;background:var(--border);margin:0 .5rem}
.ctls{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem}
.sel{height:2rem;display:inline-flex;align-items:center;gap:.375rem;border:1px solid var(--input);
  border-radius:.5rem;padding:0 .5rem 0 .625rem;font-size:var(--t-control);font-weight:600;background:transparent}
.sel svg{width:1rem;height:1rem;opacity:.6}
.sel.ph{color:var(--muted-foreground)}
.inp{height:2rem;display:inline-flex;align-items:center;gap:.375rem;border:1px solid var(--input);
  border-radius:.5rem;padding:0 .625rem;font-size:var(--t-control);color:var(--muted-foreground);background:transparent}
.inp svg{width:1rem;height:1rem;opacity:.6}
.inp.val{color:var(--foreground)}
.check{display:inline-flex;align-items:center;gap:.5rem;font-size:var(--t-control);font-weight:600}
.cbox{width:1rem;height:1rem;border:1px solid var(--input);border-radius:4px;flex:none;
  display:flex;align-items:center;justify-content:center}
.cbox.on{background:var(--primary);border-color:var(--primary);color:var(--primary-foreground)}
.cbox svg{width:.875rem;height:.875rem}

/* ---- pills ---- */
.pill{display:inline-flex;align-items:center;gap:.25rem;height:1.25rem;padding:0 .5rem;border-radius:999px;
  border:1px solid transparent;font-size:var(--t-caption);font-weight:600;white-space:nowrap;line-height:1}
.pill.sec{background:var(--secondary);color:var(--secondary-foreground)}
.pill.out{border-color:var(--border);color:var(--foreground)}
.pill.ok{background:color-mix(in oklch,var(--success) 12%,transparent);color:var(--success)}
.pill.warn{background:color-mix(in oklch,var(--warning) 12%,transparent);color:var(--warning)}
.pill.info{background:color-mix(in oklch,var(--info) 12%,transparent);color:var(--info)}
.pill.bad{background:color-mix(in oklch,var(--destructive) 12%,transparent);color:var(--destructive)}
.pill.pri{background:var(--primary);color:var(--primary-foreground)}

/* ---- workspace card ---- */
.wsWrap{flex:1;min-height:0;display:flex}
.ws{flex:1;min-height:0;min-width:0;display:grid;grid-template-columns:23rem minmax(0,1fr);
  background:var(--card);overflow:hidden}

.ws.one{grid-template-columns:minmax(0,1fr)}
.listpane{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;
  border-right:1px solid var(--border);background:color-mix(in oklch,var(--muted) 20%,var(--card))}
.ws.one .listpane{border-right:0}
.listscroll{flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column}
.grp{flex:none;display:flex;flex-direction:column}
.grp h2{position:sticky;top:0;z-index:1;margin:0;padding:.5rem .75rem;font-size:var(--t-table);line-height:1.45;
  font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-foreground);
  background:color-mix(in oklch,var(--muted) 70%,var(--card));border-bottom:1px solid var(--border)}
.row{flex:none;display:grid;grid-template-columns:.5rem minmax(0,1fr);gap:0 .375rem;align-items:start;
  padding:.625rem .75rem;text-align:left;border-bottom:1px solid var(--border)}
.row.current{background:var(--secondary)}
.rowtop{grid-column:2;display:flex;align-items:baseline;gap:.5rem;min-width:0}
.dot{grid-column:1;width:.4375rem;height:.4375rem;margin-top:.375rem;border-radius:999px;background:var(--primary);flex:none}
.rowname{font-size:var(--t-control);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row.unread .rowname{font-weight:700}
.rowtime{margin-left:auto;font-size:var(--t-caption);color:var(--muted-foreground);white-space:nowrap}
.rowline2{grid-column:2;display:flex;align-items:center;gap:.375rem;min-width:0;margin-top:.125rem}
.snip{font-size:var(--t-caption);color:var(--muted-foreground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.row.unread .snip{color:var(--foreground)}
.snip .you{color:var(--muted-foreground)}
.rownote{grid-column:2;font-size:var(--t-caption);color:var(--muted-foreground);margin-top:.1875rem}
.emptywrap{flex:1;min-height:0;display:flex;padding:1rem}
.emptybox{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;
  padding:1.5rem;text-align:center;text-wrap:balance;border:1px dashed var(--border);border-radius:.75rem}
.emptyhead{display:flex;flex-direction:column;align-items:center;gap:.5rem;max-width:24rem}
.emptyicon{width:2.5rem;height:2.5rem;border-radius:.5rem;background:var(--muted);color:var(--muted-foreground);
  display:flex;align-items:center;justify-content:center}
.emptyicon svg{width:1.25rem;height:1.25rem}
.emptybox b{font-size:var(--t-section);font-weight:600}
.emptybox span.desc{font-size:var(--t-body);color:var(--muted-foreground)}
.sk{background:var(--muted);border-radius:.375rem}

/* ---- thread pane ---- */
.threadpane{min-width:0;min-height:0;display:flex;flex-direction:column;background:var(--card)}
.thhead{flex:none;display:flex;flex-wrap:wrap;align-items:flex-start;gap:.75rem;padding:1rem;
  border-bottom:1px solid var(--border);background:var(--card)}
.thwho{min-width:0;flex:1;display:flex;flex-direction:column;gap:.125rem}
.thwho h2{margin:0;font-size:var(--t-section);line-height:1.4;font-weight:600;display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
.thmeta{font-size:var(--t-caption);color:var(--muted-foreground)}
.thmeta a{color:var(--primary);text-decoration:underline;text-underline-offset:3px}
.labelbox{display:flex;flex-direction:column;gap:.25rem;align-items:flex-end}
.labelrow{display:flex;align-items:center;gap:.5rem}
.labelrow span.lab{font-size:var(--t-label);font-weight:600;color:var(--muted-foreground)}
.labeldesc{font-size:var(--t-caption);color:var(--muted-foreground);text-align:right;max-width:26ch}
.icobtn{width:2rem;height:2rem;border-radius:.5rem;display:inline-flex;align-items:center;justify-content:center;
  color:var(--foreground)}
.icobtn svg{width:1rem;height:1rem}
.msgs{flex:1;min-height:0;overflow:hidden;padding:0 1rem 1rem;display:flex;flex-direction:column}
.subjectline{flex:none;padding:.875rem 1rem .5rem;font-size:var(--t-section);line-height:1.4;font-weight:600;
  display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}
.subjectline .count{font-size:var(--t-caption);font-weight:400;color:var(--muted-foreground)}
.msg{flex:none;display:grid;grid-template-columns:2rem minmax(0,1fr);gap:.75rem;
  border-top:1px solid var(--border);padding:.75rem 0 .875rem;font-size:var(--t-body)}
.msg:first-child{border-top:0}
.msg.collapsed{flex:none;display:flex;align-items:center;gap:.5rem;padding:.5rem 0}
.msg.collapsed .snip{flex:1;min-width:0;font-size:var(--t-caption);color:var(--muted-foreground);
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.msg .hdr{display:flex;align-items:baseline;gap:.375rem;flex-wrap:wrap}
.msg .who{font-size:var(--t-control);font-weight:600}
.msg .addr{font-size:var(--t-caption);color:var(--muted-foreground)}
.msg .when{margin-left:auto;font-size:var(--t-caption);color:var(--muted-foreground);white-space:nowrap}
.msg .sub{display:flex;align-items:center;gap:.25rem;font-size:var(--t-caption);color:var(--muted-foreground);
  margin:.0625rem 0 .5rem}
.msg .sub svg{width:.75rem;height:.75rem;opacity:.7}
.msg .bodytext{max-width:78ch}
.msg p{margin:0 0 .5rem}
.msg p:last-child{margin-bottom:0}
.msg .none{color:var(--muted-foreground)}
.quotedbtn{display:inline-flex;align-items:center;justify-content:center;height:1.125rem;min-width:1.75rem;
  margin-top:.625rem;padding:0 .375rem;border-radius:.25rem;background:var(--secondary);
  color:var(--muted-foreground);font-size:.75rem;line-height:1;letter-spacing:.08em}
.div{display:flex;align-items:center;gap:.75rem;color:var(--muted-foreground);font-size:var(--t-caption);
  padding:.625rem 0}
.div::before,.div::after{content:"";flex:1;height:1px;background:var(--border)}
.divsub{text-align:center;font-size:var(--t-caption);color:var(--muted-foreground);margin-top:-.375rem}
.relwrap{position:relative;display:inline-flex}
.menu{position:absolute;top:calc(100% + .25rem);z-index:6;min-width:12rem;padding:.25rem;border-radius:.5rem;
  background:var(--popover);color:var(--popover-foreground);text-align:left;
  box-shadow:0 0 0 1px color-mix(in oklch,var(--foreground) 10%,transparent),0 10px 30px color-mix(in oklch,var(--foreground) 18%,transparent)}
.menu.right{right:0}.menu.left{left:0}
.menuitem{display:flex;align-items:center;gap:.5rem;padding:.3125rem .375rem;border-radius:.375rem;
  font-size:var(--t-control)}
.menuitem.on{background:var(--accent);color:var(--accent-foreground)}
.menuitem .tick{width:1rem;display:inline-flex;flex:none}
.menuitem .tick svg{width:.875rem;height:.875rem}
.menuitem .desc{margin-left:auto;font-size:var(--t-caption);color:var(--muted-foreground)}
.menugroup{padding:.3125rem .375rem;font-size:var(--t-label);font-weight:600;color:var(--muted-foreground)}
.menusep{height:1px;margin:.25rem -.25rem;background:var(--border)}
.menuitem.sub{padding-left:1.75rem}
.notice{font-size:var(--t-caption);color:var(--muted-foreground)}

/* ---- alerts / banners ---- */
.banners{flex:none;display:flex;flex-direction:column;gap:.5rem;padding:0 1rem 1rem}
.alert{position:relative;display:grid;grid-template-columns:auto 1fr;gap:.125rem .5rem;
  border:1px solid var(--border);border-radius:.5rem;padding:.5rem .625rem;font-size:var(--t-body);background:var(--card)}
.alert svg{width:1rem;height:1rem;grid-row:span 2;transform:translateY(.125rem)}
.alert.info{border-color:color-mix(in oklch,var(--info) 20%,transparent);background:color-mix(in oklch,var(--info) 5%,transparent);color:var(--info)}
.alert.warn{border-color:color-mix(in oklch,var(--warning) 20%,transparent);background:color-mix(in oklch,var(--warning) 5%,transparent);color:var(--warning)}
.alert.ok{border-color:color-mix(in oklch,var(--success) 20%,transparent);background:color-mix(in oklch,var(--success) 5%,transparent);color:var(--success)}
.alert.bad{color:var(--destructive)}
.alert .act{margin-top:.5rem;display:flex;gap:.5rem;flex-wrap:wrap}
.alert b{font-weight:600}
.linkbtn{font-size:var(--t-control);font-weight:600;color:inherit;text-decoration:underline;text-underline-offset:4px}
.linkpri{color:var(--primary)}

/* ---- action row ---- */
.actions{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;padding:1rem;
  border-top:1px solid var(--border);background:var(--card)}
.btn{height:2rem;border-radius:.5rem;padding:0 .625rem;display:inline-flex;align-items:center;justify-content:center;
  gap:.375rem;font-size:var(--t-control);font-weight:600;border:1px solid transparent;white-space:nowrap}
.btn svg{width:1rem;height:1rem}
.btn.pri{background:var(--primary);color:var(--primary-foreground)}
.btn.out{border-color:var(--border);background:var(--background)}
.btn.sec{background:var(--secondary);color:var(--secondary-foreground)}
.btn.ghost{color:var(--foreground)}
.btn.bad{background:color-mix(in oklch,var(--destructive) 10%,transparent);color:var(--destructive)}
.btn.sm{height:1.75rem;font-size:var(--t-control);border-radius:.5rem;padding:0 .625rem}
.btn.off{opacity:.5}
.btn.last{margin-left:.75rem}
.caption{margin-left:auto;font-size:var(--t-caption);color:var(--muted-foreground)}
.reason{flex-basis:100%;font-size:var(--t-body);color:var(--muted-foreground);display:flex;gap:.5rem;flex-wrap:wrap}
.closedline{flex:1;display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;font-size:var(--t-body);color:var(--muted-foreground)}

/* ---- composer ---- */
.composer{flex:none;border-top:1px solid var(--border);background:color-mix(in oklch,var(--muted) 35%,var(--card));
  padding:1rem;display:flex;flex-direction:column;gap:.5rem}
.composer .head{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;font-size:var(--t-control);font-weight:600}
.composer .sub{font-size:var(--t-caption);color:var(--muted-foreground)}
.ta{border:1px solid var(--input);border-radius:.5rem;background:var(--card);padding:.5rem .625rem;
  font-size:var(--t-control);line-height:1.5;min-height:5.5rem}
.ta.ro{color:var(--muted-foreground);background:color-mix(in oklch,var(--muted) 60%,var(--card))}
.ta p{margin:0 0 .5rem}
.ta p:last-child{margin:0}
.shimmer{height:.6rem;border-radius:999px;background:var(--muted);margin-bottom:.5rem}
.frow{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem}
.fright{margin-left:auto;display:flex;gap:.5rem;align-items:center}

/* ---- dialogs ---- */
.ovl{position:absolute;inset:0;background:color-mix(in oklch,var(--foreground) 10%,transparent);
  display:flex;align-items:center;justify-content:center;padding:1rem}
.dlg{width:100%;max-height:100%;overflow:hidden;background:var(--popover);color:var(--popover-foreground);border-radius:.75rem;padding:1rem;
  display:flex;flex-direction:column;gap:1rem;
  box-shadow:0 0 0 1px color-mix(in oklch,var(--foreground) 10%,transparent),0 18px 50px color-mix(in oklch,var(--foreground) 18%,transparent)}
.dlg.sm{max-width:24rem}.dlg.md{max-width:32rem}.dlg.lg{max-width:36rem}
.dlgtitle{font-size:var(--t-overlay);line-height:1.3;font-weight:600}
.dlgdesc{font-size:var(--t-body);color:var(--muted-foreground)}
.dlgfoot{margin:0 -1rem -1rem;border-top:1px solid var(--border);background:color-mix(in oklch,var(--muted) 50%,transparent);
  padding:1rem;display:flex;justify-content:flex-end;gap:.5rem;align-items:center;border-radius:0 0 .75rem .75rem}
.dlgfoot{flex-wrap:wrap}
.dlgfoot .why{flex:1 1 100%;order:-1;font-size:var(--t-body);color:var(--muted-foreground)}
.sheetfull{position:absolute;inset:0;background:var(--popover);display:flex;flex-direction:column}
.sheetfull .body{flex:1;overflow:hidden;padding:1rem;display:flex;flex-direction:column;gap:1rem}
.legend{font-size:var(--t-label);font-weight:600;margin-bottom:.5rem}
.fieldlab{font-size:var(--t-label);font-weight:600;display:block;margin-bottom:.375rem}
.fielddesc{font-size:var(--t-body);color:var(--muted-foreground)}
.chips{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem}
.chips.one{grid-template-columns:minmax(0,1fr)}
.chip{display:flex;align-items:flex-start;gap:.5rem;font-size:var(--t-body)}
.sublab{font-size:var(--t-label);font-weight:600;color:var(--muted-foreground);margin:.75rem 0 .5rem}
.count{font-size:var(--t-caption);color:var(--muted-foreground);text-align:right}
.panel{border:1px solid var(--border);border-radius:.5rem;background:color-mix(in oklch,var(--muted) 40%,transparent);
  padding:.75rem;display:flex;flex-direction:column;gap:.625rem}
.discl{border:1px solid var(--border);border-radius:.5rem;padding:.625rem .75rem;display:flex;flex-direction:column;gap:.5rem}
.discl .hd{display:flex;align-items:center;gap:.375rem;font-size:var(--t-card);font-weight:600}
.discl .hd svg{width:1rem;height:1rem}
.struck{text-decoration:line-through;color:var(--muted-foreground)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:var(--t-caption);color:var(--muted-foreground)}
.linkrow{display:flex;align-items:center;gap:.625rem;border:1px solid var(--border);border-radius:.5rem;padding:.5rem .625rem}
.linkrow .who{min-width:0;flex:1;display:flex;flex-direction:column}
.linkrow .who b{font-size:var(--t-control);font-weight:600}
.linkrow .who span{font-size:var(--t-caption);color:var(--muted-foreground)}
.card{border-radius:.75rem;background:var(--card);padding:1rem;display:flex;flex-direction:column;gap:.75rem;
  box-shadow:0 0 0 1px color-mix(in oklch,var(--foreground) 10%,transparent)}
.card h3{margin:0;font-size:var(--t-card);font-weight:600}
.card .desc{font-size:var(--t-body);color:var(--muted-foreground)}

/* ---- region focus ---- */
.dim{opacity:.22;filter:grayscale(1)}
`;
