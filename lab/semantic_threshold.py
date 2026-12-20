"""Pick the similarity bar (AI_SEMANTIC_MIN) for "covered in other words" matches.

Input: the file from Admin > People and invites > AI (v2) > "Download labelled match pairs"
(similarity and your ✓/✗ for each requirement/resume pair; no resume text).

    pip install -r lab/requirements.txt
    python lab/semantic_threshold.py looney-bin-semantic-pairs.json [--min-precision 0.85]

It prints precision, recall and F1 for each possible bar, recommends the lowest bar whose precision
meets --min-precision (best F1 among those), and saves lab/semantic_threshold.png. Set the result
as the Pages variable AI_SEMANTIC_MIN. Runs on your laptop only; the live app stays JavaScript.
"""
import argparse
import json
import sys

import pandas as pd
from sklearn.metrics import precision_recall_curve, roc_auc_score


def load(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    df = pd.DataFrame(data.get("pairs", []))
    if df.empty:
        sys.exit("No labelled pairs yet. Label some matches with ✓/✗ in Deep match analysis first.")
    df = df.dropna(subset=["similarity"])
    # The latest label wins if the same pair was labelled twice.
    df = df.sort_values("at").drop_duplicates(subset=["requirement", "similarity"], keep="last")
    return df, data.get("threshold_now")


def table(df):
    precision, recall, thresholds = precision_recall_curve(df["label"], df["similarity"])
    rows = pd.DataFrame({"threshold": thresholds, "precision": precision[:-1], "recall": recall[:-1]})
    rows["f1"] = 2 * rows.precision * rows.recall / (rows.precision + rows.recall).replace(0, 1)
    rows["shown"] = [int((df["similarity"] >= t).sum()) for t in rows.threshold]
    return rows.round(3)


def recommend(rows, min_precision):
    ok = rows[rows.precision >= min_precision]
    if ok.empty:
        return None
    return ok.sort_values(["f1", "threshold"], ascending=[False, True]).iloc[0]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("file")
    ap.add_argument("--min-precision", type=float, default=0.85)
    ap.add_argument("--plot", default="lab/semantic_threshold.png")
    a = ap.parse_args()
    df, now = load(a.file)
    pos, n = int(df.label.sum()), len(df)
    print(f"{n} labelled pairs: {pos} right, {n - pos} wrong. Current bar: {now}")
    if pos == 0 or pos == n:
        sys.exit("Need both right and wrong labels to compare bars.")
    print(f"ROC AUC of similarity alone: {roc_auc_score(df.label, df.similarity):.3f}")
    rows = table(df)
    print(rows.to_string(index=False))
    best = recommend(rows, a.min_precision)
    if best is None:
        print(f"\nNo bar reaches precision {a.min_precision}. Collect more labels or lower --min-precision.")
    else:
        print(f"\nRecommended AI_SEMANTIC_MIN = {best.threshold:.2f} (precision {best.precision:.2f}, recall {best.recall:.2f}, F1 {best.f1:.2f})")
    try:
        import matplotlib

        matplotlib.use("Agg")
        import matplotlib.pyplot as plt

        fig, ax = plt.subplots(figsize=(7, 4))
        ax.plot(rows.threshold, rows.precision, label="precision")
        ax.plot(rows.threshold, rows.recall, label="recall")
        ax.plot(rows.threshold, rows.f1, label="F1")
        if now:
            ax.axvline(now, linestyle="--", color="gray", label=f"current bar {now}")
        ax.set_xlabel("similarity bar")
        ax.set_ylim(0, 1.05)
        ax.legend()
        ax.set_title("Covered-in-other-words matches: choosing the bar")
        fig.tight_layout()
        fig.savefig(a.plot, dpi=120)
        print(f"Saved {a.plot}")
    except Exception as e:  # plotting is optional
        print("Plot skipped:", e)


if __name__ == "__main__":
    main()
