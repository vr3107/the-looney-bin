# The Looney Bin lab (Python, offline)

Experiments that tune the live app's AI. Nothing here runs on the website: the app stays
JavaScript on Cloudflare; the lab measures, compares and recommends settings that are then copied
into the app (usually as a Pages variable).

## Setup

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r lab/requirements.txt
```

## 1. The similarity bar for "covered in other words"

Deep match analysis shows a requirement as covered when a resume line is similar enough
(`AI_SEMANTIC_MIN`, now 0.64). To tune it:

1. In Deep match analysis, press ✓ or ✗ on matches (admins can also label the near misses).
2. Admin › People and invites › AI (v2) › **Download labelled match pairs**. The file holds the
   requirement name, the similarity and your label. No resume text.
3. Run:

   ```bash
   python lab/semantic_threshold.py looney-bin-semantic-pairs.json --min-precision 0.85
   ```

   It prints precision, recall and F1 for each bar, recommends one, and saves a chart.
4. Set the recommended value as the `AI_SEMANTIC_MIN` Pages variable and redeploy.

What you learn: precision vs. recall, choosing a decision threshold, ROC AUC, and why a labelled
evaluation set beats guessing.

## Ideas for next experiments

- Compare embedding models (`bge-base` vs `bge-m3`) on the same labelled pairs.
- Train a small classifier (similarity + must-have + requirement length) instead of one bar.
- Reproduce the browser's "Picked for you" logistic regression with scikit-learn on exported,
  anonymized signals and compare it with gradient boosting.
