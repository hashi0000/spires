import React from 'react';
import { fireEvent,render,screen,waitFor } from '@testing-library/react';
import FollowUps from './FollowUps';
import type { Booking } from '../types/types';
const mockCall=jest.fn();
jest.mock('../utils/firebase',()=>({functions:{}}));
jest.mock('firebase/functions',()=>({ httpsCallable: (_:unknown,name:string)=>(data:unknown)=>mockCall(name,data) }));
const bookings=['alex','sam'].map(id=>({id,bookingNumber:'TEST-'+id,hirerEmail:id+'@example.invalid',hirerName:id,status:'completed',pickupTime:'2025-01-01'})) as unknown as Booking[];
beforeEach(()=>{
  mockCall.mockReset().mockImplementation((name,data)=>Promise.resolve({data:data.action==='list'?{history:[],contacts:[],failed:[]}:
    data.action==='preview'?{previews:data.items.map((item:any)=>({...item,stamp:'preview',subject:'Test subject',html:'test'}))}:{ok:true}}));
});
afterEach(()=>jest.restoreAllMocks());
test('requires selection, preview, acknowledgement and confirmation, then sends only to selected customers',async()=>{
 const confirm=jest.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
 render(<FollowUps bookings={bookings} open={jest.fn()}/>);
 const box=await screen.findByLabelText('Select sam@example.invalid');
 const preview=screen.getByRole('button',{name:'Preview emails'}) as HTMLButtonElement;
 expect(preview.disabled).toBe(true);
 fireEvent.click(box);fireEvent.click(preview);
 const send=await screen.findByRole('button',{name:'Send 1 request'}) as HTMLButtonElement;
 expect(send.disabled).toBe(true);
 fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(send);
 expect(confirm).toHaveBeenCalledTimes(1);
 expect(mockCall.mock.calls.some(([name])=>name==='sendReviewRequest')).toBe(false);
 fireEvent.click(send);
 await screen.findByText(/1 of 1 accepted/);
 expect(mockCall.mock.calls.filter(([name])=>name==='sendReviewRequest')).toEqual([['sendReviewRequest',{confirmed:true,id:'sam',email:'sam@example.invalid',stamp:'preview'}]]);
});
test('no selection is possible if history fails to load',async()=>{
 mockCall.mockRejectedValueOnce(new Error('offline'));
 render(<FollowUps bookings={bookings} open={jest.fn()}/>);
 await waitFor(()=>expect(screen.getByRole('alert')).toBeTruthy());
 expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
 expect((screen.getByRole('button',{name:'Preview emails'}) as HTMLButtonElement).disabled).toBe(true);
});
