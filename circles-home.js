// Daily SOS asks for everything about your Circles in one request. The bell is a
// separate module, so its part is handed over here.
let give;
export const firstNotifications=new Promise(r=>{give=r});
export const giveNotifications=list=>give(list||null);
