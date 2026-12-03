// Старая реализация графика смен из index.html (до выноса в js/domain/schedule.js).
// Нужна только тесту schedule.test.js: он сверяет новую логику с этой. Не подключать на страницы.
// Ожидает глобальные shiftConfig, helpConfig, rosterConfig, getLocalDateStr.
const getRotatingPairs=()=>[[1,2],[3,4],[5,6],[7,1],[2,3],[4,5],[6,7]];
const dayDiff=(a,b)=>Math.round((new Date(b+"T12:00:00")-new Date(a+"T12:00:00"))/86400000);
function isWorkDay(ds,first){const p=((dayDiff(first,ds)%4)+4)%4;return p===0||p===1}
function getWorkDayIndex(ds,first){
  const diff=dayDiff(first,ds),pos=((diff%4)+4)%4;
  if(pos>=2)return null;
  return (diff>=0?Math.floor(diff/4):Math.ceil((diff-3)/4))*2+pos;
}
const getPairForWorkDay=(wdi,offset)=>{const idx=(((wdi+(+offset||0))%7)+7)%7;return{index:idx,pair:getRotatingPairs()[idx]}};
function isMyShortDay(ds){
  if(!shiftConfig||!shiftConfig.myNumber||!shiftConfig.firstWorkDay)return false;
  const wdi=getWorkDayIndex(ds,shiftConfig.firstWorkDay);
  return wdi!==null&&getPairForWorkDay(wdi,shiftConfig.offset).pair.includes(+shiftConfig.myNumber);
}
function getOtherShiftFirstWorkDay(){
  if(!shiftConfig||!shiftConfig.firstWorkDay)return null;
  const d=new Date(shiftConfig.firstWorkDay+"T12:00:00");d.setDate(d.getDate()+2);return getLocalDateStr(d);
}
function countNonWorkWeekdays(start,target,firstRef){
  if(!firstRef)return -1;
  const s=new Date(start+"T12:00:00"),t=new Date(target+"T12:00:00");
  if(t<=s)return -1;
  let count=0;const d=new Date(s);d.setDate(d.getDate()+1);
  while(d<=t){const dow=d.getDay();if(dow!==0&&dow!==6&&!isWorkDay(getLocalDateStr(d),firstRef))count++;d.setDate(d.getDate()+1)}
  return count;
}
const isWeekendStr=ds=>{const w=new Date(ds+"T12:00:00").getDay();return w===0||w===6};
function getHelpPositionForDate(ds){
  if(!helpConfig||!helpConfig.lastMyHelpDate||!shiftConfig||!shiftConfig.firstWorkDay||!shiftConfig.myNumber)return null;
  if(isWeekendStr(ds)||isWorkDay(ds,shiftConfig.firstWorkDay))return null;
  const anchor=helpConfig.lastMyHelpDate,my=+shiftConfig.myNumber;
  if(ds===anchor)return my;
  const count=countNonWorkWeekdays(anchor,ds,shiftConfig.firstWorkDay);
  return count<0?null:(((my-1+count)%7)+7)%7+1;
}
function getHelpPositionForDateOther(ds){
  if(!helpConfig||!helpConfig.lastOtherHelpDate)return null;
  const otherFirst=getOtherShiftFirstWorkDay();
  if(!otherFirst||isWeekendStr(ds)||isWorkDay(ds,otherFirst))return null;
  const anchor=helpConfig.lastOtherHelpDate;
  if(ds===anchor)return 1;
  const count=countNonWorkWeekdays(anchor,ds,otherFirst);
  return count<0?null:count%7+1;
}
const isMyHelpDay=ds=>!!(helpConfig&&shiftConfig&&shiftConfig.myNumber&&getHelpPositionForDate(ds)===+shiftConfig.myNumber);
function getShortPairForOtherShift(ds){
  const of=getOtherShiftFirstWorkDay();
  if(!of||!shiftConfig)return null;
  const wdi=getWorkDayIndex(ds,of);
  return wdi===null?null:getPairForWorkDay(wdi,shiftConfig.offset).pair;
}
const autoType=ds=>isWorkDay(ds,shiftConfig.firstWorkDay)?(isMyShortDay(ds)?"short":"work"):(!isWeekendStr(ds)&&isMyHelpDay(ds)?"help":"weekend");
