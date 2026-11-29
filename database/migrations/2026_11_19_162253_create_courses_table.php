<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Student courses become rows that a department owns. Students point at one
     * course through users.course_id.
     */
    public function up(): void
    {
        Schema::create('courses', function (Blueprint $table) {
            $table->id();
            $table->string('code', 16)->unique();
            $table->string('name');
            $table->foreignId('department_id')->nullable()->index()->constrained()->nullOnDelete();
            $table->timestamps();
        });

        // Demo/test installs expect the initial course codes to exist after
        // migrate; production can add and rename courses through the admin UI.
        DB::table('courses')->insert([
            ['code' => 'BSIT', 'name' => 'Bachelor of Science in Information Technology', 'created_at' => now(), 'updated_at' => now()],
            ['code' => 'CSM', 'name' => 'College of Science and Mathematics', 'created_at' => now(), 'updated_at' => now()],
            ['code' => 'BSN', 'name' => 'Bachelor of Science in Nursing', 'created_at' => now(), 'updated_at' => now()],
        ]);

        Schema::table('users', function (Blueprint $table): void {
            $table->foreign('course_id')->references('id')->on('courses')->restrictOnDelete();
        });

        // The consolidated users migration already contains the nullable
        // course_id column. Its foreign key is added below.
    }

    public function down(): void
    {
        Schema::dropIfExists('courses');
    }
};
