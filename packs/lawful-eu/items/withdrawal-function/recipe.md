## Done when
The check passes on the PR's preview: on a site that sells, the shared footer (or another place shown on every page) links a withdrawal function labelled "withdraw from contract here" or the national wording ("Vertrag widerrufen" in Germany, "odstúpiť od zmluvy tu" in Slovakia, "se rétracter du contrat ici" in France), which opens a form that asks for the consumer's name, the order and the e-mail for the confirmation, and ends in a "confirm withdrawal" button that sends the trader the withdrawal and the consumer an acknowledgement with its date and time.

## Make what is missing
- **The link:** add "Vertrag widerrufen" (per locale) to the shared footer, beside the AGB and the withdrawal instructions, and in the order confirmation e-mail.
- **The form:** use the shop system's own withdrawal function where it has one (Shopware, Shopify and WooCommerce apps; the order history of the customer account) and link its public entry point for guests; otherwise a small form on the site that sends the withdrawal to the operator's order inbox and an acknowledgement to the consumer.
- **The instructions:** keep the withdrawal instructions (Widerrufsbelehrung) and the model form; they don't replace the function.

## Stacks
- **Next.js / Payload:** a `withdraw` route with a form whose submissions go to a Payload collection (or the order system's API) and send the acknowledgement; the footer link in the footer global.
- **Shopify / Shopware / WooCommerce:** the platform's or an app's withdrawal function, its guest entry point linked from the footer menu.

## Hand off only when
The orders live in a system the repo can't reach (a third-party shop or booking engine): say which function to switch on there, and link it.

## Owning layer
- **site:** the route, the form and the footer link in the site's code.
- **toolkit:** a shared form component or order integration, fixed there once.
- **person:** the operator decides where withdrawals go and confirms which contracts carry no right of withdrawal.
- Don't change the shop's order logic or refund handling for this item.

## Forbidden shortcuts
- A "Vertrag widerrufen" link to the withdrawal instructions, the model form PDF, a mailto: or the contact form.
- A function only inside the customer account, with no way in for guest orders.
- A form that asks for more than the name, the order and the e-mail, or that never sends an acknowledgement.
- The link only on the pages the check crawled.

## Don't
- Don't add the function to a site whose contracts carry no right of withdrawal without the operator confirming it; don't claim an exemption either without them.
