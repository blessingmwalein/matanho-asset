import unittest
from backend.app.services.report_release import fee_error,release_error
class ReportControls(unittest.TestCase):
 def test_missing_fee(self):self.assertIsNotNone(fee_error({}))
 def test_zero_fee_needs_evidence(self):self.assertIsNotNone(fee_error({'management_expenses':[{'type':'Management fee','amount':0}]}))
 def test_zero_with_evidence(self):self.assertIsNone(fee_error({'management_expenses':[{'type':'Management fee','amount':0,'evidence':'waiver'}]}))
 def test_negative_fee(self):self.assertIsNotNone(fee_error({'management_expenses':[{'type':'Management fee','amount':-1,'evidence':'x'}]}))
 def test_nonfinite_fee(self):self.assertIsNotNone(fee_error({'management_expenses':[{'type':'Management fee','amount':'NaN','evidence':'x'}]}))
 def test_subcent_fee(self):self.assertIsNotNone(fee_error({'management_expenses':[{'type':'Management fee','amount':'.001','evidence':'x'}]}))
 def test_client_services_blocked(self):self.assertIsNotNone(release_error(['Client Services'],'Approved',True,'Evidence reviewed'))
 def test_unverified_blocked(self):self.assertIsNotNone(release_error(['Portfolio Manager'],'Approved',False,'Evidence reviewed'))
 def test_draft_blocked(self):self.assertIsNotNone(release_error(['Portfolio Manager'],'Draft',True,'Evidence reviewed'))
 def test_repeat_blocked(self):self.assertIsNotNone(release_error(['Portfolio Manager'],'Delivered',True,'Evidence reviewed'))
 def test_manager_release(self):self.assertIsNone(release_error(['Portfolio Manager'],'Approved',True,'Evidence reviewed'))
 def test_short_note(self):self.assertIsNotNone(release_error(['Portfolio Manager'],'Approved',True,'ok'))
