export const HOME_WELCOME_SEEN_KEY='lowwin:home-welcome:v1';

export function homeWelcomeSeen(){
 try{return localStorage.getItem(HOME_WELCOME_SEEN_KEY)==='seen'}catch{return false}
}

export function markHomeWelcomeSeen(){
 try{localStorage.setItem(HOME_WELCOME_SEEN_KEY,'seen')}catch{/* The mounted Home still tracks the visit. */}
}
