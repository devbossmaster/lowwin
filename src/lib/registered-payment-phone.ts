import {normalizePaymentPhone,paymentPhoneProblem} from './payment-phone';

export const REGISTERED_PAYMENT_PHONE_URL='/api/profile/registered-phone';

export type RegisteredPaymentPhone={userId:string;phone:string|null};

export function suggestedPaymentPhone(registration:RegisteredPaymentPhone|null|undefined,userId:string|undefined,method:string){
 if(!method||!registration||registration.userId!==userId||!registration.phone)return '';
 const phone=normalizePaymentPhone(registration.phone);
 return phone&&!paymentPhoneProblem(phone,method)?`0${phone.slice(3)}`:'';
}
