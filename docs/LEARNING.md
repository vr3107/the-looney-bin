# Learning ML and Gen AI with The Looney Bin

Each stage adds a real feature to The Looney Bin and explains the idea behind it, using this app's own code and data. Stages 1–3 are built; 4–6 come next.

| Stage | Feature | Idea | Code |
|---|---|---|---|
| 1 | Feedback signals | Labels and features | `js/learning.js` (stage 1) |
| 2 | "Picked for you" ranking | Logistic regression, gradient descent, cold start, explanations | `js/learning.js` (stage 2) |
| 3 | "How your search is learning" panel | Held-out testing, accuracy vs a baseline, ranking quality (AUC) | `js/learning.js` (stage 3) |
| 4 | Matching by meaning | Embeddings, cosine similarity, vector search | next |
| 5 | Grounded tailoring | Retrieval-augmented generation (RAG) | later |
| 6 | Learning from outcomes | Outcome labels, A/B thinking, LLM-as-judge | later |

---

## Stage 1 — Feedback signals: labels and features

**The idea.** A supervised model learns from *examples*. Each example has:

- **features** (x): numbers that describe the thing, and
- a **label** (y): the answer we want the model to predict.

The hardest part of real ML is usually getting good labels. The trick here is that people already give them while using the app; nobody has to fill in a survey.

**In The Looney Bin**, labels come from what you already do:

| You… | Label | Weight |
|---|---|---|
| save a job | 1 ("interested") | 1 |
| apply | 1 | 1.5 |
| get an interview | 1 | 3 |
| get an offer | 1 | 4 |
| hide a job | 0 ("not for me") | 1 |

Weights say how much to trust a signal: an interview is much stronger evidence than a save. Un-hiding a job removes its example, and hiding a job you saved replaces the "interested" example. That's *label cleaning*.

**Features.** Each example stores the job's features *at that moment* (`features()` in `js/learning.js`):

- **From the match score** (`js/ats-score.js`): skills, keywords, title, experience and education fit, each 0 to 1.
- **About the job:** remote, hybrid or on-site; salary listed; how recently it was posted (`exp(−days/14)`, so it fades smoothly); seniority; contract; company careers site; Easy Apply.
- **Title words, with the hashing trick:** each word goes through a hash function into one of 48 slots. The model can learn "analytics" or "platform" without a fixed vocabulary. Two words can land in the same slot (a *collision*), which is the price of that simplicity.

All features are scaled to about 0..1, so no single feature dominates just because its numbers are bigger. That's *feature scaling*.

**Try it:** open the browser console on the Find page and run `learningInternals.features(liveResults[0])`.

---

## Stage 2 — A personal ranking model: logistic regression

**The model.** Logistic regression computes a weighted sum of the features and squashes it into a probability between 0 and 1:

```
z = w₁x₁ + w₂x₂ + … + b          (a weighted sum)
p = 1 / (1 + e^(−z))              (the sigmoid: "how likely you'd want this job")
```

**Training is gradient descent.** Start with all weights at 0. For every example, the error is `p − y`. Each weight moves a little in the direction that shrinks the error:

```
w ← w − rate × (average of error × feature  +  λ × w)
```

`fit()` repeats this 300 times (*epochs*). The `λ × w` term is **L2 regularization**: it keeps weights small, so a handful of examples can't make the model extreme. That's protection against **overfitting**.

**Class balance.** If you hide 50 jobs and save 5, a lazy model could just say "no" to everything. `fit()` weights the smaller class up so both count equally.

**Cold start.** With very little data, a model is mostly noise. "Picked for you" only appears once there are at least 5 examples of each label. Until then, the panel shows how many more are needed.

**Using it.** With **Sort › Picked for you**, each job gets:

```
rank = 0.7 × p (what you tend to want)  +  0.3 × match score (how well your resume fits)
```

Blending keeps resume fit in the picture even when your preferences are strong.

**Explaining it.** For a linear model, each feature's *contribution* is `weight × value`. The ★ For you badge shows the largest positive contributions ("Remote", "analytics in the title"). The panel lists the biggest positive and negative weights. This is model interpretability at its simplest; it's why linear models are still popular.

**Try it:** `personalScore(liveResults[0])` in the console returns `{ p, why }`.

---

## Stage 3 — Measuring it: is the model any good?

A model is only useful if it predicts examples it **hasn't seen**. Testing on training data hides overfitting.

`evaluate()` uses **5-fold cross-validation**:

1. Shuffle your examples and split them into 5 parts.
2. Train on 4 parts and test on the 5th.
3. Repeat so every part is the test part once.

It reports three numbers in the panel:

- **Accuracy:** how often `p ≥ 0.5` matches the real label.
- **Baseline:** the same test using only the plain match score. A model that can't beat a simple baseline isn't worth using.
- **Ranking quality (AUC):** how often a job you wanted scores higher than one you hid. 50% is guessing and 100% is perfect. For ranking, this matters more than accuracy.

With few examples, these numbers jump around. That's *variance*, and it's why more data beats cleverer models.

---

## Privacy by design

- Your model trains **in your browser** on **your** examples only.
- It's saved in your own account data (`data.learn`), and **Reset learning** deletes it.
- Nothing is pooled across people. Pooling is a later topic (federated learning, differential privacy) with real trade-offs.

## Next: Stage 4 — matching by meaning (Gen AI)

Keyword matching misses "ETL pipelines" vs "data integration". **Embeddings** turn text into vectors where similar meanings sit close together. The plan:

- Compute embeddings for resume bullets and job requirements with Cloudflare Workers AI (the `AI` binding already used for tailoring).
- Compare them with cosine similarity.
- Add a "means the same" layer to the match score.
