# The Hair, Heart, & Happiness Journal

An interactive edition of **The Hair, Heart, & Happiness Journal: A Curly Girl's Guide to Self Acceptance** by Casey Voss (The Curl Boss).

There are no accounts and no server. Each visitor’s journal stays in their own browser (`localStorage`). The same static files work on a laptop and on a phone.

## Run locally

From this folder:

```bash
python3 -m http.server 8080
```

Open [http://localhost:8080/](http://localhost:8080/).

Any static file server works. Links to `css/`, `js/`, and `assets/` are relative, so you do not need a special base path locally.

## Pages

- **Cover** — the original teal cover art.
- **Hello Curlfriend** — the letter and the keyword glossary (Detoxing, Hydration, Filling, Seal, Diffusing).
- **11 steps of curly hair wellness** — the hand-drawn icons from the journal. “Scan the QR code to order products” opens the link that was encoded in the QR.
- **Product Combinations** — wash routines, refresh routines, the styling tip, and the same shop link.
- **Daily Curl Tracker** — weekday, day 1–7, the hair scale from VERY SAD to VERY HAPPY, yes/no pills, circle checkboxes, and the written lines.
- **Heart Tracker** and **Happiness Tracker** — the feeling boxes, lists, affirmation, and the arched More / Less panels.
- **History** — a month calendar. Days with an entry are filled. Choose a day to open it.

The QR code on the steps page and the products page both decode to:

<https://linktr.ee/qr/b5633260-12e9-4b63-88cf-95c5e2a1e22e?utm_source=qr_code>

## Saving entries

- Pick the **journal date**. That date is the record. The weekday circles and the day 1–7 picker are answers inside the record.
- Edits save on their own. The bar under the navigation says when the day is saved.
- **History** shows which days have anything written.
- **Export** downloads `hair-heart-happiness-journal.json`.
- **Import** merges a backup into this browser. If a day exists in both, the file replaces that day, after you confirm. Products and combos in the file are merged by id. A backup from before custom products still imports and leaves the product list on this device alone.
- **Clear this day** asks you to confirm, then removes only the open date.

## Your products

On **Product Combinations**, **My Products** is a private list in this browser: a name, an optional type (leave-in, cream, gel, mousse, shine, or other), and an optional note or link. Delete asks you to confirm.

Those products are listed after Casey's defaults under **What did I fill with** and **What did I seal with**, marked **Mine**. **+ Add** on those questions saves a product without leaving the tracker. **My Combos** pairs two products, and that pair shows up under **What combo did I use?**.

A custom choice keeps a stable id plus the name. Renaming a product updates the tracker. Deleting it leaves the saved name on days you already wrote.

**Export** includes the product list and the combos along with the days.

Entries never leave the device unless you export them. Clearing the browser’s site data, or using a private window, removes them.

## GitHub Pages

This repository is a project site, so it is published at:

`https://<user>.github.io/hair-heart-happiness/`

For this repo that is [https://camrider42-fenzo.github.io/hair-heart-happiness/](https://camrider42-fenzo.github.io/hair-heart-happiness/).

[`.github/workflows/pages.yml`](.github/workflows/pages.yml) deploys on every push to `main`. There is no build step. The workflow uploads the site files.

One-time setting, which has to be chosen in the GitHub repository (these files do not change it):

1. Open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.

After that, a push to `main` runs the workflow and updates the site. Leave the source on GitHub Actions. “Deploy from a branch” would ignore this workflow.

Relative URLs are what make the project subpath work. A link written `/css/styles.css` would look at the domain root and break on Pages; `css/styles.css` resolves inside `/hair-heart-happiness/`.

## Print

Print styles hide the navigation and the save tools, keep the floral pages, and add the shop URL after the QR links.
