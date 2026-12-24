// One idea: the connection is a wire. It is whole, or you see where it is cut.
export const STYLE = `
:root {
  color-scheme: light dark;
  --ground: light-dark(#e6eeed, #10272b);
  --sheet: light-dark(#f8fbfa, #17343a);
  --ink: light-dark(#12302f, #e3efec);
  --dim: light-dark(#48615f, #a3bdb9);
  --rule: light-dark(#b9ccc9, #35565b);
  --wire: light-dark(#0d5c63, #74c9c4);
  --on-wire: light-dark(#ffffff, #0b2226);
  --cut: light-dark(#a8174b, #ff8fae);
  --care: light-dark(#7a5200, #edc067);
  --code: light-dark(#dfe9e7, #0c2024);
  font: 1.0625rem/1.55 Seravek, "Gill Sans Nova", Ubuntu, Calibri, "Source Sans Pro", sans-serif;
}
*, ::before, ::after { box-sizing: border-box; }
body { margin: 0; background: var(--ground); color: var(--ink); overflow-wrap: break-word; }
main { max-width: 56rem; margin: 0 auto; padding: clamp(2rem, 7vw, 5rem) clamp(1rem, 4vw, 2rem) 3rem; }
h1 { margin: 0; font-size: clamp(2.25rem, 7vw, 3.75rem); line-height: 1.05; font-weight: 600; letter-spacing: -.02em; }
h2, h3 { line-height: 1.2; font-weight: 600; text-wrap: balance; }
p, ol, ul { max-width: 40rem; text-wrap: pretty; }
a { color: var(--wire); text-underline-offset: .15em; }
code, pre { font: .875rem/1.5 ui-monospace, "Cascadia Code", Menlo, Consolas, monospace; }
:focus-visible { outline: 3px solid var(--wire); outline-offset: 3px; border-radius: 4px; }
h2:focus { outline: none; }
.intro { margin: 1rem 0 2.5rem; font-size: 1.25rem; line-height: 1.45; }
.unseen { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.hint { margin: .25rem 0; color: var(--dim); font-size: 1rem; }
.error { margin: .5rem 0 0; color: var(--cut); font-weight: 600; }
.error:empty { display: none; }

/* The message people start from. */
.start { margin-bottom: 2rem; }
.start label { display: block; margin-bottom: .35rem; font-weight: 600; }
.start textarea { display: block; width: 100%; min-height: 3.25rem; max-height: 14rem; padding: .7rem .9rem; border: 2px solid var(--wire); border-radius: 10px; background: var(--sheet); color: var(--ink); font: inherit; resize: vertical; field-sizing: content; }
.start textarea::placeholder { color: var(--dim); opacity: 1; }
.start ul { margin: .25rem 0 1rem; padding: 0; list-style: none; }
.start li a { display: inline-block; padding: .3rem 0; }
.message { margin: 0 0 2.5rem; padding: clamp(1.1rem, 4vw, 2rem); border-radius: 14px; background: var(--sheet); }
.message[hidden] { display: none; }
.message h2 { margin: 0; font-size: 1.375rem; }
.message h3 { margin: 1.5rem 0 .5rem; font-size: 1.125rem; }
.message ol { padding-left: 1.4rem; }
.message ol > li { margin: .7rem 0; padding-left: .25rem; }
.message li p { margin: 0; }
.message li summary { color: var(--dim); font-size: 1rem; }
.message .on { margin-bottom: 0; }

/* The app, the wire, the server. */
.line { display: grid; grid-template-columns: 10rem minmax(2.5rem, 1fr) minmax(0, 28rem); align-items: end; }
.end label { display: block; margin-bottom: .35rem; font-weight: 600; }
.end select, .end input { display: block; width: 100%; height: 3.25rem; padding: 0 .9rem; border: 2px solid var(--wire); border-radius: 10px; background: var(--sheet); color: var(--ink); font: inherit; }
/* The arrow is drawn here: the browser's own sits on the border. */
.end select { appearance: none; padding-right: 2.5rem; background: linear-gradient(45deg, transparent 50%, var(--wire) 50%) right 1.35rem center / .4rem .4rem no-repeat, linear-gradient(-45deg, transparent 50%, var(--wire) 50%) right .95rem center / .4rem .4rem no-repeat, var(--sheet); }
.end input::placeholder { color: var(--dim); opacity: 1; }
.end input[aria-invalid=true] { border-color: var(--cut); }
.wire { display: flex; align-items: center; height: 3.25rem; }
.wire i { flex: 1; height: 0; border-top: 4px solid var(--wire); }
.line[data-state=idle] i { border-top: 3px dotted var(--rule); }
.line[data-state=checking] i { height: 4px; border: 0; background: repeating-linear-gradient(90deg, var(--wire) 0 10px, transparent 10px 18px); background-size: 18px 4px; animation: run .5s linear infinite; }
.line[data-state=partial] i:last-child { border-top: 3px dotted var(--wire); }
.line[data-state=cut] i { border-color: var(--cut); }
.line[data-state=cut] i:first-child { transform: rotate(9deg); transform-origin: left; margin-right: 5px; }
.line[data-state=cut] i:last-child { transform: rotate(9deg); transform-origin: right; margin-left: 5px; }
@keyframes run { to { background-position: 18px 0; } }

.cloud { display: grid; grid-template-columns: auto 1fr; gap: 0 .6rem; margin: 1.25rem 0 0; }
.cloud[hidden] { display: none; }
.cloud input { width: 1.2rem; height: 1.2rem; margin: .2rem 0 0; accent-color: var(--wire); }
.cloud p { grid-column: 2; margin: 0; }
button { font: inherit; font-weight: 600; cursor: pointer; border-radius: 10px; }
#check { margin-top: 1.5rem; min-width: 10rem; height: 3.25rem; padding: 0 2rem; border: 0; background: var(--wire); color: var(--on-wire); font-size: 1.125rem; }
#check:hover { filter: brightness(1.12); }
#check[aria-disabled=true] { opacity: .65; cursor: progress; }
.quiet { min-height: 2.75rem; padding: .25rem 1rem; border: 2px solid var(--wire); background: transparent; color: var(--wire); }
.quiet:hover { background: var(--sheet); }

/* The answer. */
.verdict { margin-top: 3.5rem; }
.verdict > h2 { margin: 0; font-size: clamp(1.75rem, 5vw, 2.5rem); letter-spacing: -.01em; }
.verdict > p { margin: .5rem 0 0; font-size: 1.125rem; }
.verdict > .more { margin-top: 3rem; color: var(--ink); font-size: 1.375rem; letter-spacing: 0; }
.more + .advice { margin-top: 1rem; }
.fail > h2 { color: var(--cut); }
.pass > h2 { color: var(--wire); }
.advice { margin-top: 2rem; padding: clamp(1.1rem, 4vw, 2rem); border-radius: 14px; background: var(--sheet); }
.advice h3 { margin: 0; font-size: 1.375rem; }
.advice h4 { margin: 2rem 0 .5rem; font-size: 1.125rem; }
.advice h5 { margin: 1.25rem 0 .35rem; font-size: 1rem; }
.advice ol { padding-left: 1.4rem; }
.advice ol li { padding-left: .25rem; }
.advice li { margin: .4rem 0; }
.saw { color: var(--dim); overflow-wrap: anywhere; }
.links { padding: 0; list-style: none; font-size: 1rem; overflow-wrap: anywhere; }
.code { position: relative; margin: .75rem 0; border-radius: 8px; background: var(--code); }
.code pre { margin: 0; padding: 1rem; padding-right: 5.5rem; white-space: pre-wrap; overflow-wrap: anywhere; }
.code button { position: absolute; top: .4rem; right: .4rem; min-height: 2.25rem; padding: 0 .75rem; border: 1px solid var(--rule); border-radius: 6px; background: var(--sheet); color: var(--ink); font-size: .9375rem; }
.letter pre { font: inherit; padding-bottom: 4rem; padding-right: 1rem; }
.letter button { top: auto; bottom: .75rem; right: auto; left: 1rem; min-height: 2.5rem; border: 0; background: var(--wire); color: var(--on-wire); font-size: 1rem; }
summary { padding: .45rem 0; cursor: pointer; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem 1rem; margin-top: 2rem; }
.actions p { margin: 0; }
.report { display: block; width: 100%; height: 12rem; margin-top: 1rem; padding: .75rem; border: 2px solid var(--rule); border-radius: 8px; background: var(--sheet); color: var(--ink); font: .875rem/1.5 ui-monospace, Menlo, Consolas, monospace; }

/* The same wire, step by step. */
.steps { margin-top: 3rem; }
.steps h2 { font-size: 1.375rem; }
.steps ol { max-width: none; margin: 0; padding: 0; list-style: none; }
.steps li { position: relative; padding: 0 0 1.1rem 2.25rem; }
.steps li::before { content: ""; position: absolute; left: .5rem; top: .85rem; bottom: -.85rem; border-left: 4px solid var(--wire); }
.steps li:last-child::before { display: none; }
.steps li::after { content: ""; position: absolute; left: 0; top: .2rem; width: 1.25rem; height: 1.25rem; border: 4px solid var(--wire); border-radius: 50%; background: var(--wire); }
.steps .warn::after, .steps .need::after { border-color: var(--care); background: var(--ground); }
.steps .skip::after, .steps .stop::after { background: var(--ground); }
.steps .fail::after { border: 0; border-radius: 0; background: linear-gradient(45deg, transparent 41%, var(--cut) 41% 59%, transparent 59%), linear-gradient(-45deg, transparent 41%, var(--cut) 41% 59%, transparent 59%); }
.steps .fail::before, .steps .stop::before, .steps .need::before, .steps .todo::before { border-left: 3px dotted var(--rule); }
.steps .todo::after { border: 3px solid var(--rule); background: var(--ground); }
.steps .now::after { border-color: var(--wire); animation: beat 1s ease-in-out infinite alternate; }
@keyframes beat { to { transform: scale(.6); } }
.steps .todo::before { left: .53rem; }
.steps .todo .name { color: var(--dim); font-weight: 400; }
.name { font-weight: 600; }
.mark { margin-left: .6rem; white-space: nowrap; color: var(--dim); }
.fail .mark { color: var(--cut); font-weight: 600; }
.warn .mark, .need .mark { color: var(--care); font-weight: 600; }
.steps summary { display: inline-block; padding: 0; list-style: none; }
.steps summary::-webkit-details-marker { display: none; }
.steps summary::after { content: ""; display: inline-block; width: .5rem; height: .5rem; margin-left: .7rem; border: solid var(--dim); border-width: 0 2px 2px 0; transform: translateY(-.2rem) rotate(45deg); }
.steps [open] > summary::after { transform: translateY(.05rem) rotate(225deg); }
.steps summary:hover .name { text-decoration: underline; text-underline-offset: .2em; }
.steps details p { margin: .35rem 0; overflow-wrap: anywhere; }
.steps pre { margin: .5rem 0; padding: .75rem 1rem; border-radius: 8px; background: var(--code); white-space: pre-wrap; overflow-wrap: anywhere; }

footer { margin-top: 4.5rem; padding-top: 1.5rem; border-top: 3px dotted var(--rule); color: var(--dim); font-size: 1rem; }
footer h2 { margin: 0; color: var(--ink); font-size: 1.125rem; }

@media (max-width: 44rem) {
  .line { grid-template-columns: 1fr; }
  .wire { flex-direction: column; align-items: flex-start; height: 2.5rem; padding-left: 1.5rem; }
  .server { margin-top: .35rem; }
  .wire i, .line[data-state] i { width: 0; border-top: 0; border-left: 4px solid var(--wire); }
  .line[data-state=idle] i { border-left: 3px dotted var(--rule); }
  .line[data-state=checking] i { width: 4px; border: 0; background: repeating-linear-gradient(180deg, var(--wire) 0 10px, transparent 10px 18px); background-size: 4px 18px; animation-name: fall; }
  .line[data-state=partial] i:last-child { border-top: 0; border-left: 3px dotted var(--wire); }
  .line[data-state=cut] i { border-color: var(--cut); }
  .line[data-state=cut] i:first-child { transform: rotate(-22deg); transform-origin: top; margin: 0 0 2px; }
  .line[data-state=cut] i:last-child { transform: rotate(-22deg); transform-origin: bottom; margin: 2px 0 0; }
  #check { width: 100%; }
  .code:not(.letter) pre { padding-right: 1rem; padding-top: 3.25rem; }
}
@keyframes fall { to { background-position: 0 18px; } }
@media (prefers-reduced-motion: reduce) { *, ::before, ::after { animation: none !important; } }
`;
