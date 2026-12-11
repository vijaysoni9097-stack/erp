"""Mobile usernames, optional email and minimum-five passwords without a cap."""
import unittest
from unittest.mock import patch
from sqlalchemy import select
import test_auth as auth
from test_auth import SessionLocal, PASSWORD
from app.models import PharmacistProfile


class MobileLoginTests(unittest.TestCase):
    setUp = auth.AuthTests.setUp
    login = auth.AuthTests.login
    headers = auth.AuthTests.headers

    def admin_headers(self):
        with SessionLocal() as db:
            db.get(PharmacistProfile, 1).role = 'superadmin'; db.commit()
        return self.headers()

    def create(self, headers, **changes):
        payload = dict(first_name='Mobile', last_name='User', phone='98765 43210',
            license_number='MOBILE-1', pharmacy_name='Test Shop', password='abcde')
        payload.update(changes)
        return self.client.post('/api/v1/users', headers=headers, json=payload)

    def mobile_login(self, password='abcde', mobile='9876543210'):
        return self.client.post('/api/v1/auth/login', json=dict(mobile=mobile, password=password))

    def test_mobile_user_without_email_and_five_character_password(self):
        headers = self.admin_headers()
        with patch('app.services.welcome_email.smtplib.SMTP') as smtp:
            response = self.create(headers)
            self.assertEqual(response.status_code, 201, response.text)
            self.assertIsNone(response.json()['email'])
            self.assertEqual(response.json()['phone'], '+919876543210')
            self.assertEqual(response.json()['welcome_email_status'], 'not_provided')
            smtp.assert_not_called()
        for mobile in ('9876543210', '+91 98765-43210', '00919876543210'):
            response = self.mobile_login(mobile=mobile)
            self.assertEqual(response.status_code, 200, response.text)
            self.assertIsNone(response.json()['profile']['email'])
        self.assertEqual(self.mobile_login(password='wrong').status_code, 401)
        self.assertEqual(self.create(headers, phone='9123456780', license_number='MOBILE-2').status_code, 201)

    def test_passwords_longer_than_128_create_login_reset_and_change(self):
        headers = self.admin_headers(); long_password = 'x' * 2048
        response = self.create(headers, password=long_password)
        self.assertEqual(response.status_code, 201, response.text)
        user_id = response.json()['id']
        response = self.mobile_login(password=long_password)
        self.assertEqual(response.status_code, 200, response.text)
        token = response.json()['access_token']
        result = self.client.post('/api/v1/settings/password', headers={'Authorization': 'Bearer ' + token},
            json=dict(current_password=long_password, new_password='12345', confirm_password='12345'))
        self.assertEqual(result.status_code, 204, result.text)
        self.assertEqual(self.mobile_login(password='12345').status_code, 200)
        reset = self.client.post(f'/api/v1/users/{user_id}/reset-password', headers=headers,
            json=dict(new_password=long_password, confirm_password=long_password))
        self.assertEqual(reset.status_code, 204, reset.text)
        self.assertEqual(self.mobile_login(password=long_password).status_code, 200)

    def test_normalized_duplicates_invalid_numbers_and_short_passwords(self):
        headers = self.admin_headers(); self.assertEqual(self.create(headers).status_code, 201)
        self.assertEqual(self.create(headers, phone='+91 (98765) 43210', license_number='OTHER').status_code, 409)
        for phone in ('abc', '', '+1'):
            self.assertEqual(self.create(headers, phone=phone, license_number='OTHER').status_code, 422)
        self.assertEqual(self.create(headers, phone='9123456780', password='four').status_code, 422)
        self.assertEqual(self.mobile_login(password='four').status_code, 422)

    def test_profile_can_remove_email_keep_mobile_and_legacy_email_login_survives(self):
        headers = self.headers()
        profile = self.client.get('/api/v1/settings/profile', headers=headers).json()
        payload = {key: value for key, value in profile.items() if key not in ('id', 'role', 'created_at', 'updated_at')}
        payload.update(phone='9123456780', email='')
        response = self.client.put('/api/v1/settings/profile', headers=headers, json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertIsNone(response.json()['email'])
        self.assertEqual(self.mobile_login(password=PASSWORD, mobile='9123456780').status_code, 200)
        payload.update(phone='', email='')
        self.assertEqual(self.client.put('/api/v1/settings/profile', headers=headers, json=payload).status_code, 422)
        with SessionLocal() as db:
            self.assertIsNone(db.get(PharmacistProfile, 1).email)
