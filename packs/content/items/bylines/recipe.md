## Done when
The check passes on the PR's preview, and every article (a page with Article, BlogPosting or NewsArticle JSON-LD) shows its author's name in a byline or by the headline (not only in the site's header or footer), the same name its JSON-LD `author` gives, ideally linked to an author page.

## Make what is missing
- Take the author from the CMS: the post's author relation, or the site's author field. Render it as a byline under the headline ("By Jana Nováková"), and give the same value to the JSON-LD `author` (a `Person` with `name` and `url`, or the `Organization` when the business writes its own posts).
- When the CMS has no author for old posts, the business is the author: render its name, not a made-up person.

## Stacks
- **Next.js:** the post template renders the author from the post's data, in the server component, and builds the JSON-LD from the same object.
- **Payload + Next (payload-www):** the posts collection's `authors` relation (or a `populatedAuthors` field) feeds both the byline and the JSON-LD.
- **WordPress:** the theme's `the_author()` in the single-post template; an SEO plugin's Article schema reads the same author.
- **Astro / static:** the post's frontmatter `author`, rendered in the post layout.

## Hand off only when
Who wrote a post is found neither in the CMS nor in the business context, and the business isn't the author either: ask with the post's title.

## Owning layer
- **Site:** the article template's byline and its JSON-LD, both from one author value.
- **CMS content:** the author of each post.
- **Toolkit (payload-www):** the shared post template, when the site's blog comes from it.

## Forbidden shortcuts
- An author name only in JSON-LD, a `<meta name="author">` or a hidden element.
- A made-up author name or profile (Google: "avoid using deceptive authorship information").
- Removing the Article JSON-LD so the page isn't read as an article.

## Don't
- Don't put one person's name on every post if others wrote them.
