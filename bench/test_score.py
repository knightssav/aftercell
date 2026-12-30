"""Sanity checks for the independent scorer. Use python3 bench/test_score.py."""
import unittest
from score import compare, Parser, calc, Unsupported

class FormulaTests(unittest.TestCase):
    def test_r1c1_and_fixed_references(self):
        env = {(1,1): 0.25, (2,1): 16, (2,2): 4}
        verdict,n = compare('=RC[-1]*R1C1', '=A2*$A$1',(2,2),env,True)
        self.assertEqual(verdict, 'passed')
        self.assertEqual(n,4)

    def test_invisible_difference(self):
        env = {(1,1): 160,(1,2):50,(1,3):8000,(1,4):800}
        verdict,n = compare('=C1*0.1','=A1*5',(1,4),env,False)
        self.assertEqual(verdict,'edit_miss')
        self.assertGreater(n,0)
        self.assertEqual(env[(1,1)],160)

    def test_range_and_algebra(self):
        env = {(1,1):1,(1,2):2,(1,3):3,(1,4):6}
        self.assertEqual(compare('=SUM(A1:C1)','=C1+B1+A1',(1,4),env,False),('passed',5))
        env[(1,4)] = 99
        self.assertEqual(compare('=SUM(A1:C1)','=C1+B1+A1',(1,4),env,False)[0],'stale_or_different_cache')

    def test_unsupported_or_unsafe_is_unverified(self):
        for f in ['=A1+A1', '=Table1!A2', '=1 + bad', '=UNSUPPORTED(2)', '=SUM(A1:B6000)']:
            with self.assertRaises(Unsupported):
                calc(Parser(f,(1,1),False).parse(),{})

    def test_nonzero_inputs_and_rounding(self):
        self.assertEqual(calc(Parser('=ROUND(-1.005,2)',(1,1),False).parse(),{}),-1.01)
        self.assertAlmostEqual(calc(Parser('=2*(3+5%)-1',(1,1),False).parse(),{}),5.1)

if __name__ == '__main__':
    unittest.main()
