// Pending is also the server's gate before the operator reports the first piece.
// Only a submitted piece that is still running belongs in the inspection count.
export const firstPending=t=>t?.firstArticle==='pending'&&t.done===1;
export const firstRetest=t=>t?.firstArticle==='pending'&&
  (t.firstRetest??t.records?.some(e=>e.kind==='first.reject')??false);
export const firstStageLabel=(submitted,retry)=>submitted?(retry?'首件复验':'首件待验'):(retry?'退修待重报':'待报首件');
export const firstLabel=t=>t?.firstArticle==='pending'?firstStageLabel(firstPending(t),firstRetest(t)):'';
export const firstHint=t=>firstPending(t)?firstLabel(t)+' 1 件 · 批量 '+t.quantity+' 件，等待质检判定。':
  firstRetest(t)?'首件已退修，修复后重新报 1 件。':'先报 1 件，由质检人员确认后再继续。';
