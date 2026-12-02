const { makeEnv } = require("/home/claude/app/tests/helpers");
const c = makeEnv();
["js/lib/storage.js","js/lib/ui.js","js/domain/state.js","js/domain/migrate.js","js/domain/selectors.js","js/domain/tariff.js","js/domain/finance-api.js"].forEach(f=>{ try{c.load(f)}catch(e){console.log("load fail",f,e.message)} });
const A=c.AppStorage, ym=new Date().toISOString().slice(0,7);
A.set("wallets",{"Наличные":5000,"Карта":3000});
A.set("kartki",[{id:1,nazvanie:"Visa",limit:5000,dolg:1000,min:200,den:15,koshel:"Карта"}]);
A.set("kredity",[{id:1,nazvanie:"Кредит1",ostatok:3000,plat:500,stavka:12}]);
const F=c.FinanceAPI;
const today=ym+"-10";
try{ F.payCard({date:today,wallet:"Наличные",cardId:1,amount:200}); }catch(e){console.log("payCard err",e.message)}
try{ F.cardBuy({date:today,cardId:1,category:"Интернет",amount:50,note:"Интернет"}); }catch(e){console.log("cardBuy err",e.message)}
console.log("ops",JSON.stringify(c.State.getOps()));
const OPS=c.Calc.planOps();
console.log("planOps",JSON.stringify(OPS));
for (const s of ["card","card:Visa","cat:Интернет","reg:Интернет"]) console.log(s, c.Calc.autoFact(s,ym,OPS));
console.log("finWanted", JSON.stringify(c.Calc.finWanted().map(w=>[w.id,w.src,w.plan])));
// переименование карты и кредита
const cs=A.get("kartki"); cs[0].nazvanie="Visa Gold"; A.set("kartki",cs);
const ks=A.get("kredity"); ks[0].nazvanie="Кредит новый"; A.set("kredity",ks);
try{ F.payCredit({date:today,creditId:1,wallet:"Наличные",amount:300}); }catch(e){console.log("payCredit err",e.message)}
const OPS2=c.Calc.planOps();
console.log("after rename card:Visa Gold =",c.Calc.autoFact("card:Visa Gold",ym,OPS2),"(ожидается 200)");
console.log("after rename credit:Кредит новый =",c.Calc.autoFact("credit:Кредит новый",ym,OPS2),"(ожидается 300)");
console.log(JSON.stringify(c.State.getOps().filter(o=>o.tip==="Кредит")));
console.log(JSON.stringify(OPS2.filter(o=>o.type==="credit")));
