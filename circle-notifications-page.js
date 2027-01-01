// Puts the bell on pages that have no Circles code of their own.
import {mountNotifications} from './circle-notifications.js';
import {firstNotifications} from './circles-home.js';
const daily=document.querySelector('.top-r');
mountNotifications(bell=>{if(daily)daily.prepend(bell);else{bell.classList.add('cn-home');document.body.append(bell)}},{first:daily?firstNotifications:null,line:document.getElementById('activity-line'),currentPost:daily&&new URLSearchParams(location.search).get('chat')});
