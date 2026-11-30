RABDAN EDITION - RESIDENCE TOUR
================================
A static page: no server code, no build step, no external libraries.
Everything it needs is inside this "web" folder.

PUT IT ON THE WEBSITE
  1. Upload the whole "web" folder to the site (for example /residences/tour/).
  2. Link to it, or place it in the project page with an iframe:
       <iframe src="/residences/tour/" style="width:100%;height:100vh;border:0" allow="fullscreen"></iframe>
  3. A direct link to one home works too:  .../tour/?unit=903

AVAILABILITY, AREAS AND PRICES   ->  data/units.csv
  One line per residence. Open it in Excel or Numbers, edit, save as CSV again.
    unit        the number on the floor plan (level + number, e.g. 903)
    status      available | reserved | sold
    area_sqft   optional, shown on the card when filled in
    price_aed   optional, shown on the card when filled in
  The page reads this file every time it opens; nothing else has to be changed.

ENQUIRY FORM   ->  data/tour.json, "registerEndpoint"
  Empty = demo mode (the form says so and sends nothing).
  Set it to the website's form address and the page POSTs this JSON to it:
    { "name", "email", "phone", "unit", "level", "type", "project" }
  The page also fires a browser event "rabdan:register" with the same data,
  if the site prefers to catch it with its own script.

TYPEFACE
  The page asks for Optima. Macs and iPhones have it built in. Windows and Android
  do not, and fall back to a similar system face. For the same look everywhere,
  add the licensed Optima web font to css/tour.css (@font-face).

FILES
  index.html          the page
  css/tour.css        look
  js/tour.js          tower, choosing a home, moving in and out
  js/pano.js          the 360 viewer (WebGL)
  data/tour.json      built by tools/build_web_data.py - do not edit by hand, except "registerEndpoint"
  data/units.csv      availability (edit freely)
  img/tower/          four views of the building + one ID picture per view (which pixel is which home)
  img/pano/<type>/    360 pictures of each residence type (8K and a 4K copy for phones)

VIEW IT ON THIS MAC
  Double-click "Open Tour.command" in the folder above this one.
