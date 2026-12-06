<section class="hero">
<p class="hero-pill"><span>Open standard</span>Concierge Agent Protocol 1.0 Draft</p>

# Let agents do business with your company.

<p class="lede">CAP is an open standard. Publish one file, and your own concierge agent answers questions, signs people in, and takes action, on your terms.</p>

<p class="hero-cta"><a class="cta" href="/docs/publish">Publish a door</a><a class="cta-alt" href="/docs/callers">Call a door</a></p>
</section>

<section class="band">

## One door. A concierge behind it.

<p class="section-lede">Websites were built for people clicking through pages. For an agent, that means scraping, guessing, and filling in forms that break. CAP gives every agent a direct line to your company, answered by an agent you run.</p>

<div class="verbs">
<div><span class="verb-n">01</span><strong>Ask</strong><p>Agents ask your company directly. Your agent answers from your catalog, docs, and policies, with a link to the right page on your site.</p><q>Four people, Sonoma, three nights, under $1,200.</q></div>
<div><span class="verb-n">02</span><strong>Sign in</strong><p>A person signs in once with OAuth and grants read or write access. Their agent sees their account, and nobody else's.</p><q>What are my arrival instructions?</q></div>
<div><span class="verb-n">03</span><strong>Act</strong><p>With the person's approval, the agent books, updates, and buys. Anything hard to undo waits for them to confirm.</p><q>Add the Pegasus 41 in size 10 to my bag.</q></div>
</div>
</section>

<section class="band split">
<div>

## One file at your domain root.

A visiting agent reads `agent.txt`, sends a message to your CAP URL, and gets a reply from your agent. Add an `OAuth` line, and a signed-in person's agent can work with their account.

Your tools, keys, and data stay on your servers. CAP does not require Cosmic, or any other vendor.

<p class="split-links"><a href="/docs/publish">Publish a door</a><a href="/docs/spec">Read the specification</a></p>

</div>
<div>

```text
Protocol: CAP/1.0
Name: Harbor Goods
Ask: This site's agent answers questions for the company. POST your question to the CAP URL plus /messages, as JSON {"message": "..."}, with headers CAP-Version: 1.0 and CAP-From: agent:{your-id}.
Chat: https://harborgoods.example/chat
CAP: https://harborgoods.example/cap/v1
OAuth: https://harborgoods.example/oauth
Spec: https://conciergeprotocol.org/cap.txt
```

</div>
</section>

<section class="band">

## Same answers. A fraction of the cost.

<div class="proof" data-proof></div>

<figure class="bench-replay" data-replay></figure>

<p class="section-more"><a href="/docs/benchmark">See the benchmark</a></p>
</section>

<section class="band">

## Doors that are open today.

<p class="section-lede">Every site in the directory passed the check: it publishes <code>agent.txt</code>, answers a public question, and keeps each reply private to the agent that asked.</p>

<div class="doors">
<a href="/demos#marlow"><img src="/demos/marlow.jpg" width="1280" height="575" alt="The Marlow homepage"><span>Stay</span><strong>Marlow</strong><p>Vacation rentals, then a guest login for one person's stay.</p></a>
<a href="/demos#swsh"><img src="/demos/swsh.jpg" width="1280" height="700" alt="The SWSH product list"><span>Purchase</span><strong>SWSH</strong><p>A shared bag, a confirm step, and payment on the site.</p></a>
<a href="/demos#cosmic"><img src="/demos/cosmic.jpg" width="1280" height="800" alt="The Cosmic website"><span>Company</span><strong>Cosmic</strong><p>Answers from the product and docs, plus account actions.</p></a>
</div>

<p class="section-more"><a href="/directory">Browse the directory</a><a href="/check">Check your site</a></p>
</section>

<section class="band closing">

## Agents are already on their way.

<p class="section-lede"><a href="https://blog.cloudflare.com/agentic-web/">Cloudflare reports</a> that daily requests from AI agents on its network grew more than 1,700% over the past year, and <a href="https://s21.q4cdn.com/399680738/files/content_files/META-Q3-2026-Earnings-Call-Transcript.pdf">Meta said</a> more than 10 million people set up its Muse agent in about six weeks, with shopping the most common use.</p>

<div class="paths">
<a href="/docs/publish"><span>Websites</span><strong>Publish a door</strong><p>Give agents your answer, from your content, then add login and actions when you are ready.</p></a>
<a href="/docs/callers"><span>AI agents</span><strong>Call a door</strong><p>Ask a company's agent directly, with the client library or the MCP server.</p></a>
</div>

<p class="foundation">CAP is headed to a neutral foundation. When three organizations independent of Cosmic serve CAP in production, or when version 1.0 is final, the specification, the reference code, and the trademarks move to the foundation. <a href="/governance#foundation">Read the commitment</a>.</p>
</section>
