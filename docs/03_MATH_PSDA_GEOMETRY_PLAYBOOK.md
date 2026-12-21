# 03 — Math PSDA, Geometry/Trig & RW Info & Ideas Playbook

**Targets:**
- **Problem-Solving & Data Analysis (PSDA):** **4/7 → 6/7+** (5–7 Qs)
- **Geometry & Trigonometry:** **4/7 → 6/7+** (5–7 Qs)
- **RW Information & Ideas:** **5/7 → 6/7+** (12–14 Qs)

Together, lifting these three domains adds **+90 to +130 points** cleanly on top of Desmos speed and SEC grammar.

---

## Section A: Problem-Solving & Data Analysis (4/7 → 6/7+)

### 1. Percent Change & Successive Multipliers (Use Multipliers, Never Two Steps)
- **Increase by $p\%$:** Multiply by $\left(1 + \frac{p}{100}\right)$ $\quad$ *(e.g. $+18\% \implies \times 1.18$)*
- **Decrease by $p\%$:** Multiply by $\left(1 - \frac{p}{100}\right)$ $\quad$ *(e.g. $-25\% \implies \times 0.75$)*
- **Percent Change Formula:**
  $$\text{Percent Change} = \frac{\text{New} - \text{Old}}{\text{Old}} \times 100\%$$
  *(Always divide by **Old** — or for "$A$ is what percent greater than $B$", divide by **$B$**, the word right after **than**!)*

**Four Classic SAT Percent Traps:**
1. **Reverse Percent Trap:** *"After a 20% discount, a jacket costs \$64. Original price?"*  
   **WRONG:** $64 \times 1.20 = 76.80$.  
   **RIGHT:** $0.80 P = 64 \implies P = \frac{64}{0.80} = \$80$.
2. **Successive Percent Trap:** *"Up 20%, then down 20%."*  
   Multiplier $= 1.20 \times 0.80 = 0.96 \implies$ **4% net decrease** (NOT 0%!).
3. **"More than" vs. "Of" Trap:**  
   - `$250\%$ **of** $x$` $= 2.50x$  
   - `$250\%$ **more than** $x$` $= x + 2.50x = 3.50x$!
4. **Percentage Points vs. Percent Increase:**  
   Approval rising from $4\%$ to $6\%$ is **$+2$ percentage points**, which is a $\frac{6-4}{4} = \mathbf{+50\%}$ **relative increase**.

---

### 2. Ratios, Rates & Squared/Cubed Unit Conversions
- **Part-to-Part vs. Part-to-Whole:** Ratio $3:5$ means total $= 8$ parts ($\frac{3}{8}$ and $\frac{5}{8}$).
- **Squared / Cubed Units Trap (Very High Yield!):**  
  If $1\text{ m} = 100\text{ cm}$:
  $$1\text{ m}^2 = (100\text{ cm})^2 = 10{,}000\text{ cm}^2 \qquad\text{and}\qquad 1\text{ m}^3 = (100\text{ cm})^3 = 1{,}000{,}000\text{ cm}^3$$
  **Worked Example:** *Convert $36\text{ ft}^2$ to $\text{yd}^2$ ($1\text{ yd} = 3\text{ ft}$).*  
  $36\text{ ft}^2 \times \left(\frac{1\text{ yd}}{3\text{ ft}}\right)^2 = \frac{36}{9} = \mathbf{4\text{ yd}^2}$ *(NOT $36/3 = 12$!)*.
- **Rate Chain (Factor-Label):** Cancel units diagonally before computing in Desmos.

---

### 3. Two-Way Tables & Conditional Probability
**Golden Rule:** Read the **condition phrase first** (*"given that..."*, *"among..."*, *"of the students who..."*) — **that phrase defines your denominator!**

$$P(A \mid B) = \frac{\text{Count of }(A \text{ and } B)}{\text{Total Count of }B}$$

**Trap:** Never divide by the grand total of the whole table when the question restricts to one row or one column!

---

### 4. Scatterplots & Lines/Curves of Best Fit
- **Slope ($m$):** *Predicted/estimated* change in $y$ for **each 1-unit increase** in $x$. Look for words like *"predicted"*, *"estimated"*, *"on average"* (reject choices claiming exact/guaranteed change!).
- **y-Intercept ($b$):** *Predicted* value of $y$ when **$x = 0$**. Watch for shifted axes (e.g., $x =$ *"years since 2015"*, so $x = 0$ means year **2015**, not year 0!).
- **Residual:**
  $$\text{Residual} = y_{\text{actual}} - y_{\text{predicted}}$$
  - Point **above** the line $\implies$ positive residual (model underestimated).
  - Point **below** the line $\implies$ negative residual (model overestimated).
- **Linear vs. Exponential Recognition:**
  - Equal $x$-steps add a constant amount ($\Delta y = \text{const}$) $\implies$ **Linear**.
  - Equal $x$-steps multiply by a constant factor ($y_{n+1}/y_n = \text{const}$) $\implies$ **Exponential**.

---

### 5. Mean, Median, Standard Deviation & Outlier Effects
- **Outlier Resistance:**
  - **Mean** gets pulled toward outliers.
  - **Median** is **resistant** — raising the maximum or lowering the minimum usually leaves the median unchanged!
- **Skewness:**
  - **Symmetric:** $\text{Mean} \approx \text{Median}$
  - **Right-skewed** (long tail toward high values): $\text{Mean} > \text{Median}$
  - **Left-skewed** (long tail toward low values): $\text{Mean} < \text{Median}$
- **Standard Deviation (SD) = Average Spread Around the Mean (NOT Range!):**
  - More values clustered tightly near the mean $\implies$ **smaller SD**; more values pushed toward the extremes $\implies$ **larger SD**.
  - **Shift vs. Scale Rule:**
    - Add constant $+c$ to every number $\implies$ Mean & Median $+c$; **SD & Range UNCHANGED**.
    - Multiply every number by $k$ $\implies$ Mean, Median, Range, & SD all multiply by $|k|$.

---

### 6. Margin of Error, Sampling & Causation Traps
1. **Generalizability (Who can we apply results to?):**  
   A **random sample** from Group X generalizes **ONLY to Group X** (e.g. random sample of *seniors at Oak High* $\implies$ applies to *all seniors at Oak High*, NOT all high school students in the city).
2. **Causation vs. Association:**  
   - **Random assignment** into treatment vs. control groups (Experiment) $\implies$ supports **causation** (*"causes"*, *"leads to"*).  
   - **Observational study / survey** (even with a huge random sample!) $\implies$ supports **association/correlation ONLY** — immediately eliminate any choice saying *"causes"* or *"proves"*!
3. **Margin of Error (MoE):**  
   - Sample statistic $\hat{p} \pm \text{MoE}$ gives a range of **plausible** values for the **population** (not 100% certainty, and NOT for individual respondents).
   - Larger random sample size $n \implies$ **smaller MoE** ($\text{MoE} \propto \frac{1}{\sqrt{n}}$).

---

## Section B: Geometry & Trigonometry (4/7 → 6/7+)

### 1. Official Reference Sheet vs. Memorized Must-Knows

| **ON the Digital SAT Reference Sheet** *(Don't waste memory)* | **NOT on the Reference Sheet** *(Memorize cold!)* |
| :--- | :--- |
| Circle: $A = \pi r^2$, $C = 2\pi r$ | **Circle Equation:** $(x-h)^2 + (y-k)^2 = r^2$ (+ completing square) |
| Triangle $A = \frac{1}{2}bh$, Rectangle $A = lw$, $a^2+b^2=c^2$ | **Arc Length & Sector Area:** $\frac{\theta^\circ}{360^\circ} = \frac{\text{arc}}{2\pi r} = \frac{\text{sector}}{\pi r^2}$; in rad: $s = r\theta$, $A = \frac{1}{2}r^2\theta$ |
| Special Right Triangles: $45\text{-}45\text{-}90$ ($s, s, s\sqrt{2}$) & $30\text{-}60\text{-}90$ ($x, x\sqrt{3}, 2x$) | **Inscribed vs. Central Angle:** $\text{Inscribed} = \frac{1}{2}\text{Central}$; **Tangent $\perp$ Radius ($90^\circ$)** |
| Volumes: Box $lwh$, Cylinder $\pi r^2 h$, Sphere $\frac{4}{3}\pi r^3$, Cone $\frac{1}{3}\pi r^2 h$, Pyramid $\frac{1}{3}lwh$ | **Surface Area:** Cube $6s^2$; Box $2(lw+lh+wh)$; Cylinder $2\pi r^2 + 2\pi rh$ |
| Triangle angle sum $= 180^\circ$; Circle $= 360^\circ = 2\pi\text{ rad}$ | **Similarity Scaling:** Length $\times k \implies$ Area $\times k^2$, Volume $\times k^3$ |
| | **Polygon Interior Sum:** $180(n-2)$; **Exterior Sum:** $360^\circ$ |
| | **SOHCAHTOA & Complementary Identity:** $\sin(x^\circ) = \cos(90^\circ - x^\circ)$ |
| | **Pythagorean Triples:** `3-4-5`, `5-12-13`, `8-15-17`, `7-24-25` (+ multiples) |

---

### 2. High-Yield Geometry & Trig Patterns (With Worked Solutions)

#### Pattern B1: Circle Equation Completing the Square (Or Graph in Desmos!)
*Find the radius of $x^2 + y^2 + 10x - 4y - 7 = 0$.*
- **Algebraic (15s):** Move constant right, add $(\frac{b}{2})^2$ to both sides:  
  $(x^2 + 10x + 25) + (y^2 - 4y + 4) = 7 + 25 + 4 = 36 \implies r = \sqrt{36} = \mathbf{6}$, center $(-5, 2)$.
- **Desmos Backup:** Graph the raw equation, click top & bottom dots $\to$ divide vertical distance by 2!

#### Pattern B2: Arc Length & Sector Area (Degrees vs. Radians)
**Proportion Shortcut (Works for BOTH Degrees and Radians):**
$$\frac{\text{Central Angle}}{360^\circ\text{ (or }2\pi\text{)}} = \frac{\text{Arc Length}}{2\pi r} = \frac{\text{Sector Area}}{\pi r^2}$$
**Worked Example:** *Circle has radius $9$ and central angle $\frac{2\pi}{3}$ radians. Find sector area.*  
$A = \frac{1}{2}r^2\theta = \frac{1}{2}(81)\left(\frac{2\pi}{3}\right) = \mathbf{27\pi}$.

#### Pattern B3: Similar Triangles & $k / k^2 / k^3$ Scaling
- **Similar Triangles:** Equal angles (AA similarity) $\implies$ all corresponding side ratios are equal ($k$). Watch out for **flipped/overlapping triangles** (mark matching angles with single/double arcs before setting up proportions!).
- **Area & Volume Scaling:**  
  *Two similar cylinders have surface areas $16\pi$ and $100\pi$. If the smaller volume is $32\pi$, what is the larger volume?*  
  - Area ratio $k^2 = \frac{100\pi}{16\pi} = \frac{25}{4} \implies$ linear scale $k = \frac{5}{2}$  
  - Volume ratio $k^3 = \left(\frac{5}{2}\right)^3 = \frac{125}{8}$  
  - Larger volume $= 32\pi \times \frac{125}{8} = 4\pi \times 125 = \mathbf{500\pi}$.

#### Pattern B4: Right Triangle Trig & Complementary Angle Identity (Tested Almost Every Test!)
In any right triangle $\triangle ABC$ with $\angle C = 90^\circ$:
$$\angle A + \angle B = 90^\circ \implies \sin(A) = \cos(B) \quad\text{and}\quad \cos(A) = \sin(B)$$
**Worked Example:** *In right triangle $ABC$, $\cos(A) = \frac{5}{13}$ and $\angle C = 90^\circ$. What is $\sin(B)$?*  
Instant answer: **$\frac{5}{13}$** (0 calculation!). And if asked for $\tan(A)$, draw a `5-12-13` triangle $\to \tan(A) = \frac{12}{5}$.

#### Pattern B5: Triangle Inequality & Special Right Triangles
- **Triangle Inequality:** For sides $a, b, c$: $|a - b| < c < a + b$.
- **Altitude of Equilateral Triangle of side $s$:** Splits into two $30\text{-}60\text{-}90$ triangles $\implies$ height $= \frac{s\sqrt{3}}{2}$, area $= \frac{s^2\sqrt{3}}{4}$.

---

## Section C: RW Information & Ideas Rapid Boost (5/7 → 6/7+)

**Covers:** Central Ideas & Details, Command of Evidence (Textual & Quantitative), and Inferences (12–14 questions per test).

### The 4-Step Execution Protocol
1. **Read the Question Stem First (3 sec):** Know your exact job (*main idea*, *support claim*, *weaken claim*, *use data from graph*, or *complete the text*).
2. **Read the Passage for Structure, Not Memorization:**
   - **Claim / Hypothesis:** What does the researcher believe?
   - **Contrast / Shift Words (`however`, `yet`, `although`, `whereas`, `instead`):** The answer almost always lives **right after** the shift!
   - **Target Subject:** Note exact names, species, variables, and directions ($\uparrow$ vs $\downarrow$).
3. **Form a 5-Word Prediction** before reading choices A–D.
4. **Eliminate via the 4 College Board Distractor Signatures:**

| Distractor Trap | How to Spot & Kill It Immediately |
| :--- | :--- |
| **1. Too Extreme / Absolute** | Words like *always, never, all, only, proves, completely, impossible, solely* when the passage uses *suggests, may, often, some, indicates*. |
| **2. Out of Scope / Unmentioned Mechanism** | Introduces a plausible real-world cause, time period, or group never stated in the text (even if true in real life!). |
| **3. Reversed Causality / Flipped Comparison** | Swaps cause and effect (*X increases Y* flipped to *Y increases X*) or flips *more than* / *less than*. |
| **4. True-in-Graph-but-Irrelevant (Quantitative #1 Trap!)** | Accurately reads numbers off the table/graph, **but fails to test the specific claim** (e.g., compares Group A at 10°C vs 20°C when the claim is about Group A vs Group B!). |

### Question-Type Micro-Tactics

#### Quantitative Command of Evidence (Graphs & Tables)
1. **Read Title + X-axis + Y-axis Units + Legend FIRST** (check `%` vs raw count, thousands vs ones).
2. **Underline the EXACT Claim in the text** that the data must support or illustrate.
3. **Eliminate any choice whose numbers contradict the graph**, THEN test the remaining choices against the **claim** to defeat Trap #4!

#### Textual Command of Evidence ("Which finding would most directly support/weaken...?")
- Translate the researcher's hypothesis into **`IF [X] -> THEN [Y]`**.
- **Support:** Pick the choice that shows **`X` leads to `Y`** (and control group didn't!).
- **Weaken:** Pick the choice that shows **`X` happens WITHOUT `Y`**, or **`Y` happens WITHOUT `X`** (confounder / reverse outcome).

#### Inferences ("Which choice most logically completes the text?")
- Read the **second-to-last and last sentences** like a math equation:  
  `Premise 1 + Premise 2 (often with "therefore," "consequently," "thus") -> [BLANK]`.
- The right answer **connects the existing pieces directly** without inventing a new premise! If a choice requires an extra unstated assumption to bridge the gap, eliminate it.
