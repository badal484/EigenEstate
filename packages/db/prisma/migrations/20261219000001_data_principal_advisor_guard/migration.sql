-- Guard data_principal_requests from AI advisor sessions (privacy admin table).
CREATE POLICY advisor_guard ON data_principal_requests
  AS RESTRICTIVE
  TO eigen_app
  USING (NOT app_is_advisor());
