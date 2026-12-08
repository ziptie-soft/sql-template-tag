## [1.1.1](https://github.com/ziptie-soft/sql-template-tag/compare/v1.1.0...v1.1.1) (2026-12-08)

### 🛠 Fixes

* **deps:** override cross-spawn and minimatch to patched versions ([1496e69](https://github.com/ziptie-soft/sql-template-tag/commit/1496e694036f01b31c87722cd9d0d78993236044))

## [1.1.0](https://github.com/ziptie-soft/sql-template-tag/compare/v1.0.0...v1.1.0) (2026-11-30)

### 🛠 Fixes

* render dialect queries from a validated copy ([d324020](https://github.com/ziptie-soft/sql-template-tag/commit/d3240200765cf26a44b7ffb2fce16610ee594a32))
* tighten snowflake bare identifier validation ([877ee41](https://github.com/ziptie-soft/sql-template-tag/commit/877ee41011686e70c5471bffb8765ffea4907dfd))
* tighten the lexical context guard ([80aebb7](https://github.com/ziptie-soft/sql-template-tag/commit/80aebb75b98849c31a5e83eb900eade000c2c421))

### 🚀 Features

* **snowflake:** add escapeLike for literal LIKE/ILIKE patterns ([99fd817](https://github.com/ziptie-soft/sql-template-tag/commit/99fd8178c99ea526158086f40e38963f5b253a09))

## 1.0.0 (2026-11-28)

### 🛠 Fixes

* bind native toHex for runtime-independent coverage ([59243c4](https://github.com/ziptie-soft/sql-template-tag/commit/59243c4cadcba8523bf44cbd82a9e1930611e8d7))
* links ([48dfbb7](https://github.com/ziptie-soft/sql-template-tag/commit/48dfbb75f5de9267f0172e2011bcdcd497735495))
* no esm v2 ([1d4e49e](https://github.com/ziptie-soft/sql-template-tag/commit/1d4e49ec94ab73b83da3f286a299a2ffd4dc9ab0))
* pin conventionalcommits preset to v9 for release notes ([674f98e](https://github.com/ziptie-soft/sql-template-tag/commit/674f98e745ae913ffe804aeed52e8d006be405a3))
* remove esm ([5c37f72](https://github.com/ziptie-soft/sql-template-tag/commit/5c37f72266814eed39daadfb68f9b570395eceb2))

### 📔 Docs

* add dialects blueprint ([36e0638](https://github.com/ziptie-soft/sql-template-tag/commit/36e0638dcabab9f5d622069d00e4e3c6f45a2f96))
* document dialects and package subpaths ([1604099](https://github.com/ziptie-soft/sql-template-tag/commit/1604099dc8177184d27df03ca1f49919603add63))

### ⏩ Performance

* add dialect benchmarks ([4d9c2e3](https://github.com/ziptie-soft/sql-template-tag/commit/4d9c2e3f559e8be77cbc314123bee8dc116217ab))
* read Date time once and revise inline budget ([d2c737e](https://github.com/ziptie-soft/sql-template-tag/commit/d2c737ebd25d4fb9c57b010d0617a7d9b2fc1c8c))

### 🚀 Features

* add Apache Pinot dialect ([1515167](https://github.com/ziptie-soft/sql-template-tag/commit/1515167a693087643573f93c2b429d8cc8058fe5))
* add dialect context lexer ([28612d5](https://github.com/ziptie-soft/sql-template-tag/commit/28612d581e4ab5113eeaf301b78cdff4b82f6724))
* add dialect errors and literal helpers ([1fce161](https://github.com/ziptie-soft/sql-template-tag/commit/1fce1611008a914d544789a7340c1e28bcf0553a))
* add Snowflake bind dialect ([cc7d6b7](https://github.com/ziptie-soft/sql-template-tag/commit/cc7d6b788ceb7e6c876696e04bd3aca55b10f225))
* add Snowflake inline rendering ([47ead02](https://github.com/ziptie-soft/sql-template-tag/commit/47ead0211b6ea4ec34b7a4beff13f4af63aea514))
* add Snowflake rows() array binding ([767b598](https://github.com/ziptie-soft/sql-template-tag/commit/767b5988ea34e18bb7c40c29331a4b304169d196))

### 🧾 Other

* modernize ([#1](https://github.com/ziptie-soft/sql-template-tag/issues/1)) ([b5dd5b3](https://github.com/ziptie-soft/sql-template-tag/commit/b5dd5b3b84cbe438f680962c1858e1baf60bf1c8))
