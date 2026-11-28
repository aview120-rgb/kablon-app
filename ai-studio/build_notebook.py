"""בונה את AI_Studio.ipynb מתוך colab_server.py ו-index.html (תא אחד, מוגדר ל-T4)."""
import json, os
here = os.path.dirname(os.path.abspath(__file__))
html = open(os.path.join(here, "index.html"), encoding="utf-8").read()
server = open(os.path.join(here, "colab_server.py"), encoding="utf-8").read()
assert "'''" not in html
code = "# @title ▶️ לחצו על כפתור ההפעלה משמאל ← וחכו לקישור בסוף\nAPP_HTML_EMBED = r'''" + html + "'''\n\n" + server
nb = {
  "nbformat": 4, "nbformat_minor": 0,
  "metadata": {"accelerator": "GPU", "colab": {"provenance": [], "gpuType": "T4", "name": "AI_Studio.ipynb"},
               "kernelspec": {"display_name": "Python 3", "name": "python3"}, "language_info": {"name": "python"}},
  "cells": [
    {"cell_type": "markdown", "metadata": {"id": "intro"}, "source": [
      "# 🎬 סטודיו AI\n",
      "1. לחצו על כפתור ההפעלה ▶️ של התא למטה (אם מופיעה אזהרה – **Run anyway**).\n",
      "2. חכו כ-10–15 דקות בפעם הראשונה.\n",
      "3. בסוף יופיע קישור שמסתיים ב-`/app` – לחצו עליו והאפליקציה תיפתח. זהו!\n",
      "\n*השאירו את הלשונית הזו פתוחה בזמן העבודה.*"]},
    {"cell_type": "code", "execution_count": None, "metadata": {"id": "server", "cellView": "form"}, "outputs": [],
     "source": code.splitlines(keepends=True)}
  ]
}
json.dump(nb, open(os.path.join(here, "AI_Studio.ipynb"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("ok")
