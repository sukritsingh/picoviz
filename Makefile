FIX := $(CURDIR)/examples/data
REFS := tests/data

.PHONY: test test-py test-js examples clean serve

test: test-py test-js

test-py:
	python3 -m pytest -q

test-js:
	python3 tests/js/make_fixture.py
	node --test tests/js/test_core.mjs tests/js/test_render.mjs

examples:
	picoviz build examples/data/menin.pdb -o examples/menin-revumenib.html \
		--select 'chainA=cartoon:spectrum' \
		--select 'chainB=stick:greenCarbon:0.3' \
		--select 'chainA=surface:gray:0.7' \
		--label 'Revumenib@61.139,75.479,62.652' --title 'Menin + Revumenib'
	picoviz build examples/data/dfg-flip.h5 -o examples/dfg-flip.html \
		--select 'chainA=cartoon:spectrum' \
		--select 'resi157chainA=stick:greenCarbon:0.35' \
		--label 'PHE157@12.835,79.457,11.787' --title 'Abl DFG-flip'
	picoviz build examples/data/dfg-flip.h5 -o examples/dfg-flip-spheres.html \
		--select 'chainA=cartoon:gray' \
		--select 'resi157chainA=sphere:greenCarbon:1.0' \
		--label 'PHE157@12.835,79.457,11.787' --title 'Abl DFG-flip (spheres)'

examples-hq:  # higher-detail variants (same data, more polygons, ~no size change)
	picoviz build examples/data/menin.pdb -o examples/menin-revumenib_ultra.html \
		--select 'chainA=cartoon:spectrum' --select 'chainB=stick:greenCarbon:0.3' \
		--select 'chainA=surface:gray:0.7' --quality ultra \
		--label 'Revumenib@61.139,75.479,62.652' --title 'Menin + Revumenib (ultra)'
	picoviz build examples/data/dfg-flip.h5 -o examples/dfg-flip_high.html \
		--select 'chainA=cartoon:spectrum' --select 'resi157chainA=stick:greenCarbon:0.35' \
		--quality high --label 'PHE157@12.835,79.457,11.787' --title 'Abl DFG-flip (high)'

serve:
	python3 -m http.server 8791

clean:
	rm -f examples/*.html examples/*.pvz tests/js/fixture.json
	find . -name __pycache__ -type d -prune -exec rm -rf {} +
