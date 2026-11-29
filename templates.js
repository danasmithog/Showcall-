/* Showcall BEO templates, shared by BEO Studio (beo.html) and the owner portal quote builder (owner.html).
   Generic sample names only. Each menu row: [item, course, count, dietary tags, note].
   Dietary specials (specs) and notes are kept word for word wherever they are copied. */
(function(g){
 'use strict';
 g.ShowcallTemplates={
 gala:{name:'Sample Anniversary Gala',client:'Sample Client',date:'2027-03-07',venue:'Downtown Venue · Grand Hall',guests:400,style:'Plated',overage:5,uniform:'Formal',servers:20,chefs:8,managers:2,arrive:'14:45',entrance:'Side entrance',parking:'Venue garage (validation in vault)',markers:'cow = beef, chix = chicken, carrot = veg',notes:'Respectful, quiet, efficient — presentations during dinner.',
  beats:[['18:00','Guests arrive · stations open',0],['18:45','Invite guests to seats',0],['19:05','Salad course',0],['19:25','Documentary',1],['19:45','Clear salads · dinner service',0],['20:00','Dessert station opens',0],['21:15','Closing speech',1],['22:00','Guest departure',0]],
  menu:[['Garden salad','Salad',400,['V','GF'],''],['Sirloin filet, herb butter, red wine demi','Entree',180,['GF'],''],['Thyme roasted chicken','Entree',200,['GF'],''],['Vegetable ravioli, tomato cream','Entree',18,['V'],''],['Moroccan chickpea cake, tomato & arugula salad','Entree',1,['VG','GF'],'1 vegetarian entree free from tomatoes and nuts'],['Dessert station','Dessert',400,['V','CE'],'']],
  specs:['1 vegetarian entree free from tomatoes and nuts','2 nut free salads']},
 wedding:{name:'Wedding reception',client:'',date:'',venue:'',guests:180,style:'Plated',overage:3,uniform:'Formal',servers:9,chefs:4,managers:1,arrive:'14:00',entrance:'',parking:'',markers:'cow = beef, chix = chicken, carrot = veg',notes:'',
  beats:[['17:00','Ceremony',0],['17:30','Cocktail hour',0],['18:30','Grand entrance & toasts',1],['18:45','Salad course',0],['19:15','Dinner service',0],['20:00','First dance & cake cutting',1],['22:30','Last call',0],['23:00','Guest departure',0]],
  menu:[['Mixed greens salad','Salad',180,['V','GF','DF'],''],['Braised short rib','Entree',100,['GF'],''],['Herb chicken','Entree',75,['GF','DF'],''],['Wild mushroom risotto','Entree',5,['V','GF'],''],['Wedding cake (client provided)','Dessert',180,[],'']],specs:[]},
 corporate:{name:'Corporate holiday party',client:'',date:'',venue:'',guests:220,style:'Stations',overage:5,uniform:'Black & white',servers:9,chefs:4,managers:1,arrive:'15:30',entrance:'',parking:'',markers:'',notes:'',
  beats:[['18:00','Doors · bar & stations open',0],['19:00','CEO remarks',1],['19:15','Stations refreshed',0],['21:30','Last call',0],['22:00','Guest departure',0]],
  menu:[['Carving station','Station',220,['GF','DF'],''],['Pasta station','Station',220,['V'],''],['Dessert bites','Dessert',660,['V','CE','CN'],'']],specs:[]}};
 g.ShowcallTemplateNames={gala:'Gala template',wedding:'Wedding',corporate:'Corporate'};
})(typeof window!=='undefined'?window:globalThis);
