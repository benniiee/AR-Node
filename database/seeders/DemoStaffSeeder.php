<?php

namespace Database\Seeders;

use App\Models\Building;
use App\Models\Department;
use App\Models\Node;
use App\Models\User;
use Illuminate\Database\Seeder;

/**
 * Demo staff accounts, one per department or office, each owning its building(s), for
 * presentations. Departments are reused by name (otherwise created with the kind and colour
 * below); a listed building is handed to its department only while nobody owns it, so a real
 * assignment is never undone. Re-running never duplicates anything (keyed on name / email) and
 * resets every demo account, the admin included, to the password "password": change or remove
 * them before deployment.
 */
class DemoStaffSeeder extends Seeder
{
    /** The seeded admin (DatabaseSeeder), reset to the demo password too. */
    public const ADMIN_EMAIL = 'admin@campus.test';

    /**
     * kind: 'college' (its buildings are school buildings) or 'office' (office buildings).
     * buildings: building names this department owns.
     * shares: building names it shares with their owner (two colleges in one building).
     *
     * @var list<array{email: string, name: string, department: string, kind: string, color: string, buildings: list<string>, shares?: list<string>, places?: list<string>, head?: bool}>
     */
    public const STAFF = [
        // CCS: the Dean runs the building; the IT and CS office staff run the office the Dean assigns them.
        ['email' => 'ccs.dean@campus.test', 'name' => 'CCS Dean', 'department' => 'CCS', 'kind' => 'college', 'color' => '#2563eb', 'buildings' => ['College of Computing Studies']],
        ['email' => 'ccs.it@campus.test', 'name' => 'CCS IT Office', 'department' => 'CCS', 'kind' => 'college', 'color' => '#2563eb', 'buildings' => [], 'places' => ['IT Office'], 'head' => false],
        ['email' => 'ccs.cs@campus.test', 'name' => 'CCS CS Office', 'department' => 'CCS', 'kind' => 'college', 'color' => '#2563eb', 'buildings' => [], 'places' => ['CS Office'], 'head' => false],
        ['email' => 'csm.staff@campus.test', 'name' => 'CSM Staff', 'department' => 'CSM', 'kind' => 'college', 'color' => '#16a34a', 'buildings' => ['College of Science and Mathematics']],
        ['email' => 'ccje@campus.test', 'name' => 'CCJE Staff', 'department' => 'CCJE', 'kind' => 'college', 'color' => '#7c3aed', 'buildings' => ['College of Criminology Justice Education']],
        ['email' => 'nursing@campus.test', 'name' => 'Nursing Staff', 'department' => 'Nursing', 'kind' => 'college', 'color' => '#db2777', 'buildings' => ['College of Nursing']],
        ['email' => 'cte@campus.test', 'name' => 'CTE Staff', 'department' => 'CTE', 'kind' => 'college', 'color' => '#0891b2', 'buildings' => ['College of Teachers Education']],
        ['email' => 'ils@campus.test', 'name' => 'ILS Staff', 'department' => 'ILS', 'kind' => 'college', 'color' => '#ea580c', 'buildings' => ['ILS']],
        ['email' => 'msa@campus.test', 'name' => 'MSA Staff', 'department' => 'MSA', 'kind' => 'college', 'color' => '#65a30d', 'buildings' => ['MSA']],
        // CSWCD & CAIS: two colleges in one building, CAIS owning it; each Dean runs their own college's rooms.
        ['email' => 'cais@campus.test', 'name' => 'CAIS Dean', 'department' => 'CAIS', 'kind' => 'college', 'color' => '#0d9488', 'buildings' => ['CAIS', 'CSWCD & CAIS']],
        ['email' => 'cswcd@campus.test', 'name' => 'CSWCD Dean', 'department' => 'CSWCD', 'kind' => 'college', 'color' => '#c026d3', 'buildings' => [], 'shares' => ['CSWCD & CAIS']],
        ['email' => 'canteen@campus.test', 'name' => 'Canteen Staff', 'department' => 'Canteen', 'kind' => 'office', 'color' => '#ca8a04', 'buildings' => ['Canteen']],
        ['email' => 'cashier@campus.test', 'name' => 'Cashier Staff', 'department' => 'Cashier', 'kind' => 'office', 'color' => '#9333ea', 'buildings' => ['Cashier']],
        ['email' => 'misto@campus.test', 'name' => 'Misto Staff', 'department' => 'Misto', 'kind' => 'office', 'color' => '#b45309', 'buildings' => ['Misto']],
        ['email' => 'upress@campus.test', 'name' => 'UPress Staff', 'department' => 'UPress', 'kind' => 'office', 'color' => '#475569', 'buildings' => ['UPress']],
        // Offices in an office building nobody owns (the Pickleball Court): each runs its own room there,
        // behind a door of its own in the outside wall.
        ['email' => 'scholarship@campus.test', 'name' => 'Scholarship Office Staff', 'department' => 'Scholarship Office', 'kind' => 'office', 'color' => '#0d9488', 'buildings' => [], 'shares' => ['Pickleball Court']],
        ['email' => 'nstp@campus.test', 'name' => 'NSTP Staff', 'department' => 'NSTP', 'kind' => 'office', 'color' => '#4f46e5', 'buildings' => [], 'shares' => ['Pickleball Court']],
        // Office staff (not heads) running the two offices in the Pickleball Court: their hours and closures.
        ['email' => 'scholarship.office@campus.test', 'name' => 'Scholarship Office Coordinator', 'department' => 'Scholarship Office', 'kind' => 'office', 'color' => '#0d9488', 'buildings' => [], 'places' => ['Scholarship Office'], 'head' => false],
        ['email' => 'nstp.office@campus.test', 'name' => 'NSTP Coordinator', 'department' => 'NSTP', 'kind' => 'office', 'color' => '#4f46e5', 'buildings' => [], 'places' => ['National Service Training Program'], 'head' => false],
        // The Registrar's office: its building is handed over once one is labelled "Registrar" on the map.
        ['email' => 'registrar@campus.test', 'name' => 'Registrar Staff', 'department' => 'Registrar', 'kind' => 'office', 'color' => '#be123c', 'buildings' => ['Registrar']],
    ];

    public function run(): void
    {
        // Demo accounts share the password "password": never in production,
        // not even with db:seed --force. See README "First admin in production".
        if (app()->isProduction()) {
            $this->command?->warn('Skipped '.static::class.': demo accounts are never seeded in production.');

            return;
        }

        // The old CCS staff account is now the Dean: same account, so what it added keeps its owner.
        if (! User::where('email', 'ccs.dean@campus.test')->exists()) {
            User::where('email', 'ccs.staff@campus.test')->update(['email' => 'ccs.dean@campus.test', 'name' => 'CCS Dean']);
        }
        // Likewise the CAIS staff account is the CAIS Dean (a name someone gave it since is kept).
        User::where('email', 'cais@campus.test')->where('name', 'CAIS Staff')->update(['name' => 'CAIS Dean']);

        foreach (self::STAFF as $staff) {
            $department = Department::firstOrCreate(
                ['name' => $staff['department']],
                ['kind' => $staff['kind'], 'color' => $staff['color']],
            );

            // Its buildings, only while nobody owns them; the label follows the department's kind.
            foreach (Building::whereIn('name', $staff['buildings'])->whereNull('department_id')->get() as $building) {
                $building->update([
                    'department_id' => $department->id,
                    'category' => $department->isOffice() ? 'office' : 'school',
                ]);
            }

            // Buildings it shares with their owner: its staff place and run their own rooms there.
            foreach (Building::whereIn('name', $staff['shares'] ?? [])->where(fn ($q) => $q->whereNull('department_id')->orWhere('department_id', '!=', $department->id))->get() as $building) {
                $building->sharedDepartments()->syncWithoutDetaching([$department->id]);
            }

            $user = User::firstOrCreate(['email' => $staff['email']], ['name' => $staff['name'], 'password' => 'password']);
            // No forced password change on a demo account.
            $user->forceFill([
                'role' => 'faculty', 'department_id' => $department->id, 'is_head' => $staff['head'] ?? true,
                'password' => 'password', 'must_change_password' => false,
            ])->save();

            // Assign the office-staff accounts to the named places they run.
            // The place must belong to the same department; this keeps a rerun
            // from taking an office away from a real department assignment.
            foreach ($staff['places'] ?? [] as $placeName) {
                Node::where('name', $placeName)
                    ->where('type', 'location')
                    ->where(function ($query) use ($department): void {
                        $query->where('department_id', $department->id)
                            ->orWhereHas('building', fn ($building) => $building->where('department_id', $department->id));
                    })
                    ->update(['manager_id' => $user->id]);
            }
        }

        User::where('email', self::ADMIN_EMAIL)->first()?->forceFill(['password' => 'password', 'must_change_password' => false])->save();
    }
}
