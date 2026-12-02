export interface Group {
  id: number;
  name: string;
  description: string | null;
  created_at: string;
  updated_at: string | null;
  deleted_at: string | null;
}

export interface Member {
  id: number;
  email: string;
  first_name: string | null;
  last_name: string | null;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
}
export interface User {
  id: number;
  email: string;
  first_name: string | null;
  last_name: string | null;
  avatar: string | null;
  birthday: string | null;
  location: string | null;
  phone: string | null;
  about: string | null;
  hired_at: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string | null;
  deleted_at: string | null;
}

export interface Profile {
  id: number;
  email: string;
  first_name: string | null;
  last_name: string | null;
  avatar: string | null;
  birthday: string | null;
  location: string | null;
  phone: string | null;
  about: string | null;
  hired_at: string | null;
  department: string | null;
  position: string | null;
  is_active: boolean;
  permissions: string[];
  permission_names: string[];
  section_access: Record<string, 0 | 1 | 2>;
  groups: string[];
}
