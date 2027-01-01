import {schoolDates,monthlyStaff,Register} from './schoolRegister';
const month='2026-12';
const register:Register={month,days:{},revision:1,rates:{driver:5000,pa:1927,spires:1854},lines:[
 {date:'2026-12-01',leg:'am',role:'driver',staffId:'a',earningsPence:5000},
 {date:'2026-12-01',leg:'pm',role:'pa',staffId:'a',earningsPence:1927}
]};
test('only Tuesday through Friday and valid month boundaries',()=>{
 const days=schoolDates(month);
 expect(days[0]).toBe('2026-12-01');expect(days[days.length-1]).toBe('2026-12-31');
 expect(days.every(d=>[2,3,4,5].includes(new Date(d).getUTCDay()))).toBe(true);
 expect(schoolDates('2028-02')).toContain('2028-02-29');
});
test('both roles combine with agreed work, excluding other months and cancellations',()=>{
 const booking={driverId:'a',pickupTime:'2026-12-09T10:00Z',status:'completed',staffEarnings:[{staffId:'a',role:'driver',mode:'fixed',amountPence:8000}]};
 expect(monthlyStaff(register,[booking,{...booking,status:'cancelled'},{...booking,pickupTime:'2026-11-30T10:00Z'},{...booking,staffEarnings:[]}]))
 .toEqual([{id:'a',driver:1,pa:1,school:6927,other:8000,pending:1}]);
});
