<?php

namespace Database\Seeders;

use App\Models\User;
use Illuminate\Database\Seeder;

/**
 * Two demo admin accounts with people's names, so the activity log says who did what (as it does for
 * students) instead of "Admin". The first is the primary admin (DatabaseSeeder); it only loses the
 * placeholder name "Admin", never a name someone gave it. Re-running never duplicates anything (keyed
 * on email). Demo password "password": never seeded in production.
 */
class DemoAdminSeeder extends Seeder
{
    /**
     * @var list<array{email: string, name: string}>
     */
    public const ADMINS = [
        ['email' => DemoStaffSeeder::ADMIN_EMAIL, 'name' => 'Maria Lourdes Santos'],
        ['email' => 'admin2@campus.test', 'name' => 'Jerome Dela Cruz'],
    ];

    public function run(): void
    {
        if (app()->isProduction()) {
            $this->command?->warn('Skipped '.static::class.': demo accounts are never seeded in production.');

            return;
        }

        foreach (self::ADMINS as $admin) {
            $user = User::firstOrCreate(['email' => $admin['email']], ['name' => $admin['name'], 'password' => 'password']);
            if ($user->name === 'Admin') {
                $user->name = $admin['name'];
            }
            $user->forceFill(['role' => 'admin', 'department_id' => null, 'is_head' => true])->save();
        }
    }
}
