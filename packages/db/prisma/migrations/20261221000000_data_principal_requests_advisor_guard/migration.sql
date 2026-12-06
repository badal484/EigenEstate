CREATE POLICY advisor_guard ON data_principal_requests AS RESTRICTIVE TO eigen_app
  USING (NOT app_is_advisor()) WITH CHECK (NOT app_is_advisor());
