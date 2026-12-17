## Done when
The check passes on the PR's preview, and every visible link that asks to buy, order or book takes the visitor there: to the product, the shop, the cart or the booking form, with a tap and with the keyboard. A result of "a person must look" isn't done: give the link its address, or put the handler on a button of its own rather than in a page-wide script.

## Make what is missing
- **Find where it should lead.** Look at the same product or service elsewhere on the site: a shop link in the menu, a product page, a partner shop, an order form, the contact page's ordering section. The business context may name the shop.
- **Each link its own target:** "Buy" under a product leads to that product, not to the shop's home page, when the product has a page.
- **An address field left empty in the CMS** (`href=""` or `#` as the fallback): fill it for every entry and every language, and render no link when the field is empty.
- **The link was meant to open something** (a cart, a form): the script isn't loaded or doesn't find the element. Fix the script, and make the control a `<button type="button">`; a link is for an address.
- **Nothing can be bought yet:** take the link out, or say how to order today (a phone number, an e-mail) if the site already offers that.

## Stacks
- **WordPress and page builders:** the button widget's link field, or the theme template that prints `href="#"`; a product loop needs the product's own URL field.
- **Next.js / React:** a required `href` prop on the button component, so a missing address is a type error.
- **Payload / Strapi:** a required link field on the product or the button block.

## Hand off only when
Where to buy is found neither on the site nor in the business context: ask for the address, naming each product.

## Owning layer
- **CMS content:** the missing address of an entry's button.
- **Site:** a component or a template that prints `#` when there is no address, and the script behind a button.
- Don't touch the UI library's link component to give `#` a meaning.

## Forbidden shortcuts
- A script that only prevents the click's default, so the page no longer jumps and still nothing happens.
- A link to the home page, to the page itself or to a section that doesn't sell.
- The word changed ("Buy" to "More") while the link still leads nowhere.
- The link hidden with CSS, or marked `aria-disabled`, while the product is on sale.

## Don't
- Don't invent a shop address or a price.
- Don't fix one language or the first product only.
