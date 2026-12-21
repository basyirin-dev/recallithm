# 01 — Desmos Maximal-Speed Playbook (Digital SAT)

**Target:** Math **570 → 700–730+** | **Platform:** Official College Board Digital SAT Desmos Graphing Calculator (`https://www.desmos.com/testing/cb-digital-sat/graphing`)  
**Profile Note:** Designed for a PASUM Physical Science student who already knows the underlying algebra (Algebra 5/7, Advanced Math 6/7) and needs **mechanical speed** so Module 2 never stalls before Q19–Q22.

---

## 0. Setup, Keyboard Speed & Hard Rules

### Fast Keyboard Syntax (Never Click On-Screen Buttons When Typing Is Faster)
| Want | Type | Want | Type |
| :--- | :--- | :--- | :--- |
| Fraction $\frac{a}{b}$ | `/` (select numerator first, or use `( )`) | Regression tilde $\sim$ | `~` (Shift + backtick) |
| Exponent $x^n$ | `^` (press `→` to exit exponent) | Absolute value $\|x\|$ | `abs(` or `\|` |
| Square root $\sqrt{x}$ | `sqrt` | $\pi$ | `pi` |
| Less/greater or equal | `<=` or `>=` | Subscript $x_1, y_1$ | `x1`, `y1` (auto-subscripts) |
| List $[1,2,3]$ | `[1,2,3]` | Undo / Redo | `Ctrl+Z` / `Ctrl+Y` |

### Critical Desmos Rules on the Digital SAT
1. **Only `x` and `y` graph on the plane.** If the SAT problem uses `t`, `n`, `w`, `p`, or `m` as the main variable, **rewrite it as `x`** in Desmos.
2. **Never use reserved letters as sliders:** Avoid `x`, `y`, `e` ($\approx 2.718$), `r` (polar radius), and $\theta$. Use safe slider/constant letters: **`a, b, c, d, k, m, p, q`**.
3. **Click grey dots first:** Desmos automatically plots grey dots at **intersections, x-intercepts, y-intercepts, and vertex/extrema** when you click a curve.
4. **Zoom / Rescale fast:** Click the **Wrench icon** (top-right) to type exact bounds (e.g. `0 <= x <= 500`, `0 <= y <= 10000`) instead of scrolling blindly on large SAT word-problem numbers. Or click the **Zoom Fit** magnifying glass next to a table/list.

---

## 1. Linear & Nonlinear Systems

### Pattern 1A: Standard Intersection (2 Equations, 2 Unknowns)
**When to use:** Any system with decimals, fractions, quadratics, circles, or exponentials where substitution takes >20 seconds.  
**Desmos Recipe:**
```text
Line 1: 3.5x + 2y = 19
Line 2: y = x^2 - 4x + 1
```
Click the intersection grey dot(s) `(x, y)`. Read carefully what the question asks for: `x`, `y`, `x + y`, or `x - y`!

### Pattern 1B: "No Solution" / "Infinitely Many Solutions" with Unknown Constant `k`
**Recall:**
- Linear system **no solution** $\implies$ parallel lines (same slope, different y-intercept).
- Linear system **infinitely many solutions** $\implies$ identical lines (same slope AND same y-intercept).

**Worked Example:**  
*For what value of $k$ does the system have no solution?*  
$4x - 6y = 12$  
$kx - 9y = 5$

**Desmos Recipe:**
```text
Line 1: 4x - 6y = 12
Line 2: k*x - 9y = 5     (click "Add slider: k")
```
Drag slider `k` until Line 2 is parallel to Line 1 (`k = 6`). Double-check they don't overlap completely: at `k = 6`, intercepts differ ($-2 \neq -5/9$), so **no solution**.

**Even Faster Constant-Matching Trick (Infinite Solutions):**  
If asked for $a$ and $b$ where $ax + by = 15$ and $2x - 3y = 5$ have **infinitely many solutions**, notice $15 = 3 \times 5$, so $a = 6, b = -9$. Desmos slider confirms overlap instantly.

---

## 2. Single-Variable Equations (`y = LHS`, `y = RHS` Trick)

**When to use:** Ugly rational equations, radical equations (automatically rejects extraneous roots!), absolute value equations, exponential equations, or fractional quadratics.

**Desmos Recipe:**
1. Replace the problem's variable (e.g. $t$ or $n$) with `x`.
2. Line 1: `y = <Left-Hand Side>`
3. Line 2: `y = <Right-Hand Side>`
4. Click the intersection dot(s). The **`x`-coordinate(s)** are the exact real solutions!

**Worked Example (Radical + Extraneous Trap):**  
*Solve $\sqrt{3x + 10} = x + 2$.*
```text
Line 1: y = sqrt(3x + 10)
Line 2: y = x + 2
```
Intersection appears at **`(2, 4)`** only. Notice Desmos graphs the principal square root, so the extraneous algebraic root $x = -3$ never even appears. **Answer: `2`.**

**Large-Number Warning:** If an intersection is off-screen (e.g. $x = 120$), zoom out (`-`) or set `y = LHS - RHS` and use the Wrench to widen `x` bounds and look for the x-intercept.

---

## 3. Regression (`~`) Superpower (Biggest Time-Saver on the Digital SAT)

Regression (`~`) solves for unknown constants in **one line** without guessing sliders.

### Pattern 3A: Table-to-Equation Fitting
1. Press `+` $\to$ **Table** (or type `x1 = [1, 3, 5]` and `y1 = [5, 11, 17]`).
2. Enter the given `(x, y)` pairs into `x1` and `y1`.
3. Match the model using `~`:

| Model Type | Exact Desmos Regression Line | Output Parameters |
| :--- | :--- | :--- |
| **Linear** | `y1 ~ m*x1 + b` | Slope `m`, y-intercept `b` |
| **Quadratic (Standard)** | `y1 ~ a*x1^2 + b*x1 + c` | `a, b, c` |
| **Quadratic (Vertex)** | `y1 ~ a*(x1 - h)^2 + k` | Vertex `(h, k)` directly! |
| **Exponential** | `y1 ~ a*b^(x1)` | Initial `a`, growth factor `b` |
| **Exponential (Shifted)** | `y1 ~ a*b^(x1) + c` | Horizontal asymptote `c` |

**Worked Example (Vertex Form from 3 Points):**  
*A parabola passes through $(1, 10)$, $(3, 2)$, and $(6, 20)$. What is the minimum value of $y$?*  
```text
x1 = [1, 3, 6]
y1 = [10, 2, 20]
y1 ~ a*(x1 - h)^2 + k
```
Desmos outputs `a = 2, h = 3, k = 2` immediately; **`k = 2` is the minimum value** (or click the plotted parabola's vertex `(3, 2)`!).

### Pattern 3B: Equivalence / Identity Constant Matching (`LHS(x1) ~ RHS(x1)`)
**When to use:** "The equation $(2x + 3)(ax - 5) = 6x^2 + bx - 15$ is true for all values of $x$. What is the value of $a + b$?"  
Instead of expanding by hand and equating coefficients:

**Desmos Recipe:**
1. Create a sample list of inputs (avoid `0`, `1`, or values that make denominators zero):
   ```text
   x1 = [2, 3, 5, 7, 11]
   ```
2. Type the identity replacing `x` with `x1` and `=` with `~`:
   ```text
   (2*x1 + 3)*(a*x1 - 5) ~ 6*x1^2 + b*x1 - 15
   ```
3. Desmos instantly displays: **`a = 3, b = -1`** (with residual `e_1 = 0`, `R^2 = 1`).
4. Type `a + b` on the next line $\to$ **`2`**.

**Worked Example 2 (Rational Equivalence):**  
*If $\frac{14x + 5}{2x - 1} = a + \frac{b}{2x - 1}$ for all $x \neq \frac{1}{2}$, find $b$.*
```text
x1 = [1, 2, 3, 4, 5]
(14*x1 + 5)/(2*x1 - 1) ~ a + b/(2*x1 - 1)
```
Desmos outputs **`a = 7, b = 12`**. (Check: $7(2x-1) + 12 = 14x - 7 + 12 = 14x + 5$. Exact! **10 seconds total.**)

> **Regression Caveat:** If an unknown appears squared (e.g., `a^2`), regression finds *one* root (`+3` or `-3`). Always verify against problem constraints ("where $a > 0$") and confirm `R^2 = 1` / `RMSE = 0`.

---

## 4. Sliders for "Equivalent Expression" & "For All x" Problems

### Pattern 4A: Single-Variable Equivalent Expressions (Multiple Choice)
*Which expression is equivalent to $\frac{x^2 - 9}{x + 3} + 2(x - 1)$ for $x > -3$?*
- **Method 1 (Graph Overlap):** Graph `y = <Prompt Expression>`, then graph `y = <Choice A>`, `y = <Choice B>`, etc. Only the equivalent choice traces the **exact same curve** everywhere!
- **Method 2 (Awkward-Number Test — Faster for Rational/Radical):**
  ```text
  a = 1.73
  (<Prompt with a>)
  (<Choice A with a>)
  (<Choice B with a>)
  ```
  Use an irrational-looking decimal like `1.73` (never `0`, `1`, or `2`, which cause false matches!).

### Pattern 4B: Multi-Variable Equivalence (`x, y, z` in One Expression)
You **cannot** graph an expression with both `x` and `y` as `f(x, y)`. Instead, turn every variable into a slider with awkward decimals:
```text
a = 1.73
b = 2.41
(a^2 - b^2)/(a - b)     -> outputs 4.14
a + b                   -> outputs 4.14 (Match!)
a - b                   -> outputs -0.68 (Eliminate)
```

---

## 5. Quadratics: Vertex, Roots, Sum/Product & Discriminant

### Pattern 5A: Vertex & Intercepts
Type `y = ax^2 + bx + c` (or the given quadratic).
- Click the **peak/valley grey dot** $\to$ `(h, k)` gives axis of symmetry $x = h$ and max/min value $k$.
- Click the **x-intercept grey dots** $\to$ roots $r_1, r_2$.

### Pattern 5B: Discriminant / Number of Solutions with Parameter `c` or `k`
*For what value(s) of $k$ does $2x^2 + kx + 8 = 0$ have **exactly one** real solution?*
```text
Line 1: y = 2x^2 + k*x + 8    (slider k)
```
Drag `k` until the vertex touches the x-axis (`k = 8` or `k = -8`).  
**Alternative Split Trick:** Rewrite $2x^2 + 8 = -kx$, or better yet if constant $c$ is isolated like $3x^2 - 12x + c = 0$:
```text
Line 1: y = 3x^2 - 12x
Line 2: y = -c
```
Click the vertex of `y = 3x^2 - 12x` $\to$ `(2, -12)`. For one solution, `-c = -12` $\implies$ `c = 12`! No slider guessing needed.

### Pattern 5C: Sum / Product of Solutions (When NOT to Graph)
If the equation is already in standard form $ax^2 + bx + c = 0$, **DO NOT type it into Desmos**:
- **Sum of roots:** $-\frac{b}{a}$
- **Product of roots:** $\frac{c}{a}$
*(3 seconds mental math vs 20 seconds typing + clicking + adding.)*

---

## 6. Circle Equations & Tangent / Intersection Checks

Standard form: $(x - h)^2 + (y - k)^2 = r^2$, center $(h, k)$, radius $r$.

### Pattern 6A: Expanded Circle Equation (Skip Completing the Square!)
*Given $x^2 + y^2 - 8x + 6y - 11 = 0$, find the radius and center.*
1. Type the **exact equation as written**: `x^2 + y^2 - 8x + 6y - 11 = 0`.
2. Click the **topmost** and **bottommost** grey dots (or leftmost and rightmost):
   - Topmost: `(4, 3)`, Bottommost: `(4, -9)`.
   - **Center $x$-coord** $= 4$; **Diameter** $= 3 - (-9) = 12 \implies$ **Radius $r = 6$**; **Center $y$-coord** $= \frac{3 + (-9)}{2} = -3 \implies (4, -3)$.
3. Check with mental completing the square: $(x-4)^2 + (y+3)^2 = 11 + 16 + 9 = 36 = 6^2$. Identical!

### Pattern 6B: Inside / On / Outside & Tangent Checks
- Plot the point directly: `(7, 1)` $\to$ visually see if it is inside, on, or outside the circle.
- Plot a line `y = mx + b` $\to$ see if it intersects the circle 0, 1 (tangent), or 2 times, and click the intersection(s) for exact coordinates.

---

## 7. Inequalities & Shaded Feasible Regions

**When to use:** "Which ordered pair $(x, y)$ is a solution to the system of inequalities?" or "What is the maximum value of $x + 2y$ in the feasible region?"

**Desmos Recipe:**
1. Type both inequalities exactly:
   ```text
   Line 1: 2x + y <= 14
   Line 2: y > 3x - 2
   ```
2. **Checking MCQ Points:** Type the 4 candidate points directly (e.g. `(3, 5)`). Turn on Labels. The point inside the **double-shaded region** (and NOT on a dashed `<` or `>` boundary!) is the answer.
3. **Finding Corner Vertices:** To find exact boundary intersections, replace `<=` / `>` temporarily with `=` or look closely where the boundary lines cross and click the intersection dot.

---

## 8. Built-In Statistics Functions

Define your dataset as a capital-letter list:
```text
L = [12, 15, 18, 18, 22, 35]
```
| Function | Syntax | SAT Use |
| :--- | :--- | :--- |
| Mean | `mean(L)` | Exact average |
| Median | `median(L)` | Exact middle value |
| Standard Deviation | `stdev(L)` | Sample SD (use `stdevp(L)` for population SD; rankings match!) |
| Sum / Count | `total(L)` / `length(L)` | Quick sums & denominators |
| Min / Max / Quartiles | `min(L)`, `max(L)`, `quantile(L, 0.25)` | Range = `max(L) - min(L)`, IQR = `quantile(L, 0.75) - quantile(L, 0.25)` |
| Boxplot | `boxplot(L)` | Instant visual median, IQR, and skew comparison against `boxplot(M)` |

### Frequency Table / Dot Plot Weighted Mean Trick
In Desmos, `mean(x1, f1)` does **not** take two lists. Instead, put Values in `x1` and Frequencies in `f1`, then run:
```text
total(x1 * f1) / total(f1)
```
For the median of a frequency table, expand small counts into a list (e.g., `[1, 1, 2, 2, 2, 3]`) or locate the middle index `(total(f1) + 1) / 2` mentally.

---

## 9. Percent, Ratio & Table Checking Tricks

- **Direct Percent:** Desmos evaluates `18% of 250` $\to$ `45` directly!
- **Successive Multipliers:** `240 * 1.15 * 0.80` $\to$ `220.8`.
- **Table Matching ("Which table corresponds to $f(x) = 3(2)^x - 1$?"):**
  1. Type `f(x) = 3*2^x - 1`
  2. Insert a **Table** with `x1` values from the problem (`0, 1, 2, 3`).
  3. Change the second column header from `y1` to **`f(x1)`** $\to$ Desmos auto-fills all output values instantly!
- **Ratio Scaling:** Given $x : y = 3 : 7$ and $x = 19.5$, type `19.5 * (7/3)` $\to$ `45.5`.

---

## 10. When NOT to Use Desmos (15-Second Mental Traps)

Typing into Desmos takes ~12–20 seconds per problem. Never open Desmos when paper/mental math takes <15 seconds:

| Problem Type | Mental Shortcut (<15s) | Why Desmos Loses Time |
| :--- | :--- | :--- |
| Simple linear: $4x - 9 = 23$ | $4x = 32 \implies x = 8$ (3s) | Typing `y=LHS`, `y=RHS`, zooming |
| Slope from 2 points $(2,5), (6,17)$ | $\frac{17-5}{6-2} = \frac{12}{4} = 3$ (4s) | Setting up a table + `y1~mx1+b` |
| Sum/Product of roots of $ax^2+bx+c=0$ | Sum $= -b/a$, Prod $= c/a$ (3s) | Graphing + clicking 2 dots + adding |
| Evaluate $f(3)$ for $f(x) = 2x^2 - 5$ | $2(9) - 5 = 13$ (3s) | Typing function definition |
| Complementary trig $\sin(x)=\cos(90-x)$ | Angle sum $= 90^\circ$ (4s) | Degree/radian toggle trap |
| Basic parallel lines / triangle angles | $180^\circ$ / vertical / alt interior (5s) | Cannot draw geometric diagrams in Desmos |

---

## 11. Module 2 Pacing Triage (3-Pass System — Never Stall Before Q19–Q22)

**Root Cause from Practice 4:** Running low on focus/time and abandoning Math M2 Q19–Q20.  
**Module Budget:** 22 Questions in 35 Minutes (**95 seconds average/question**).

| Pass | Clock Target | Questions | Execution Rules |
| :--- | :--- | :--- | :--- |
| **Pass 1: Bank Easy/Medium Points** | **0:00 – 16:00** *(16 min)* | **Q1 – Q15** | Target 45–60s/Q. Use mental math on <15s problems; use Desmos immediately on systems/tables/circles. **HARD 60-SECOND BAILOUT:** If not solved by 60s, select best guess, click **Mark for Review**, move on! |
| **Micro-Reset** | **16:00** *(10 sec)* | *Between Q15 & Q16* | Look away from screen for 3 seconds, sit upright, take one deep diaphragmatic breath, sip water. Target: **$\ge 18$ minutes left** for the last 7 questions! |
| **Pass 2: Attack Hard M2** | **16:00 – 28:00** *(12 min)* | **Q16 – Q22** | You arrive at Q19–Q22 fresh with ~2 min/question. Deploy **Desmos Regression (`~`)**, **`y=LHS/RHS`**, and **Circle Graphing** first before touching messy algebra. Never leave an SPR blank. |
| **Pass 3: Review Sweep** | **28:00 – 35:00** *(7 min)* | **Marked Qs** | Return only to **Marked for Review** items (easiest marked first). Sanity-check units, sign, and "asked for $x+y$ vs $x$". Confirm all 22 bubbles are filled by 34:45. |
