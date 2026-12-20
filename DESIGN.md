# Research and dashboard design

## Who this is for

A researcher, product marketer, or founder trying to turn a collection of subreddit posts into a useful follow-up question. The routine is to define a search, understand its coverage, spot a recurring theme, and inspect original examples before deciding what to investigate or write about.

## Findings and how they shaped the redesign

| Research | Design decision |
| --- | --- |
| Sarikaya et al. studied dashboard genres and their contexts of use. Bach et al. reviewed 144 dashboards and identified patterns for composition, interaction, and data information. | Separate the search setup from the analysis and evidence. Each view answers a question. Use the planner to suggest a query, with the user reviewing it before running the search. |
| Heer and Bostock tested graphical encodings and chart-reading accuracy. | Use vertical bars for time buckets, aligned horizontal bars for one-dimensional term counts, and a table for comparing exact community counts and metrics. The sentiment chart shows a distribution with labels and counts. |
| Shneiderman describes overview, filtering, and details on demand as different information-seeking tasks. | A topic or community selection takes the researcher to examples. Topic evidence is drawn from matching sampled posts beyond the most recent general feed. Give the timeline a readable table as well as bars. |
| Proferes et al. review Reddit-specific research practices. Tufekci warns that selection and platform mechanisms limit what social-media samples can represent. Bender and Friedman connect data documentation to appropriate claims about generalizability. | Show the query, observed UTC date range, request limits, data source, and sample sizes. Label the synthetic fixture and describe how live results are checked for a requested term or phrase. A missing bucket means zero posts in the sample. It provides no estimate of Reddit-wide activity. |
| Khodak et al. provide a Reddit sarcasm benchmark. Bansal et al. found that AI explanations did not automatically improve human-AI team performance in their experimental tasks. | Describe sentiment as a model score, show its distribution, and leave interpretation separate. Qwen suggests queries and follow-up questions. Read the example posts before drawing conclusions. |

## How the numbers work

- **Activity.** Bucket timestamps by hour, day, or week depending on the observed span. Include empty buckets across that span. Each bar counts sampled posts.
- **Topics.** Find recurring English terms and short phrases, then count posts that contain each normalized term or phrase. Repeating a word in one post does not add another post to the count. The displayed ranking uses post counts. The topic reading list shows up to 12 recent matches.
- **Communities.** Show the number of sampled posts, mean engagement, and mean sentiment score. Live engagement is Reddit score plus comment count. The community filter scopes the recent reading list.
- **Sentiment.** Scores below −0.25, between −0.25 and +0.25 inclusive, and above +0.25 form three descriptive bands. These thresholds are a display choice. Sarcasm, subject of sentiment, context, and sampling all limit interpretation.
- **Evidence.** Provide the sampled headline, time, community, and source link where available. Synthetic examples have no Reddit source link. The general reading list shows up to 40 recent matching posts in the selected community or across the sample. Topic views show up to 12.

## Evaluation plan

Compare the earlier dashboard and this redesign using the same fixed sample. Give analysts three tasks: identify the most active time bucket, find the recurring topic with the greatest post coverage and inspect an example, and explain one sampling limitation. Record task correctness, time, and confidence, then ask how they would verify a candidate topic before acting on it. This comparison has yet to be run with users.

## Peer-reviewed sources

- [Sarikaya et al., What Do We Talk About When We Talk About Dashboards? IEEE TVCG](https://doi.org/10.1109/TVCG.2018.2864903)
- [Bach et al., Dashboard Design Patterns, IEEE TVCG](https://eprints.gla.ac.uk/281864/)
- [Heer and Bostock, Crowdsourcing Graphical Perception, CHI](https://hci.stanford.edu/publications/2010/crowd-perception/heer-chi2010.pdf)
- [Shneiderman, The Eyes Have It, IEEE Visual Languages](https://www.cs.umd.edu/~ben/papers/Shneiderman1996eyes.pdf)
- [Proferes et al., Studying Reddit, Social Media + Society](https://doi.org/10.1177/20563051211019004)
- [Tufekci, Big Questions for Social Media Big Data, ICWSM](https://ojs.aaai.org/index.php/ICWSM/article/view/14517)
- [Bender and Friedman, Data Statements for Natural Language Processing, TACL](https://aclanthology.org/Q18-1041/)
- [Khodak et al., A Large Self-Annotated Corpus for Sarcasm, LREC](https://aclanthology.org/L18-1102/)
- [Bansal et al., Does the Whole Exceed its Parts?, CHI](https://www.microsoft.com/en-us/research/publication/does-the-whole-exceed-its-parts-the-effect-of-ai-explanations-on-complementary-team-performance/)
